"""Validation in code: whatever produced the tree, the draft obeys the database rules."""

from app.syllabus.rules import RawTopic
from app.syllabus.schemas import DraftTopic
from app.syllabus.validate import (
    MAX_TOPICS,
    RawPrerequisite,
    RawUnit,
    check_prerequisites,
    check_tree,
)


def T(title: str, *children: RawTopic, **fields: object) -> RawTopic:
    topic = RawTopic(title, list(children))
    for name, value in fields.items():
        setattr(topic, name, value)
    return topic


def depth_of(topics: list[DraftTopic]) -> int:
    return 1 + max((depth_of(t.children) for t in topics), default=-1) if topics else -1


def test_duplicate_siblings_are_merged_with_their_children() -> None:
    unit = RawUnit(
        1,
        "Basics",
        [
            T("Normal forms", T("1NF")),
            T("normal  FORMS.", T("2NF"), T("1nf")),  # same normalized title
            T("Keys"),
        ],
    )
    checked = check_tree([unit], check_source=False)
    topics = checked.units[0].topics
    assert [t.title for t in topics] == ["Normal forms", "Keys"]
    assert [c.title for c in topics[0].children] == ["1NF", "2NF"]
    assert [t.position for t in topics] == [0, 1]
    codes = [w.code for w in checked.warnings]
    assert codes.count("DUPLICATE_MERGED") == 2  # the topics, then their "1NF"s


def test_depth_is_capped_at_three() -> None:
    deep = T("L0", T("L1", T("L2", T("L3", T("L4", T("L5"))))))
    checked = check_tree([RawUnit(1, "U", [deep])], check_source=False)
    assert depth_of(checked.units[0].topics) == 3
    level2 = checked.units[0].topics[0].children[0].children[0]
    assert [t.title for t in level2.children] == ["L3", "L4", "L5"]  # moved up, not lost
    assert "DEPTH_FLATTENED" in [w.code for w in checked.warnings]


def test_ranges_ids_and_warnings() -> None:
    unit = RawUnit(
        7,
        "",
        [
            T("Sorting", estimated_minutes=0, difficulty=9),
            T("A" + " very long title" * 10, estimated_minutes=90, difficulty=3),
            T("", T("orphan")),  # no title: dropped with its children
        ],
    )
    empty = RawUnit(8, "Nothing here", [])
    checked = check_tree([unit, empty], check_source=False)
    first, second = checked.units[0].topics
    assert checked.units[0].title == "Unit 7"
    assert (first.estimated_minutes, first.difficulty) == (None, None)  # out of range
    assert (second.estimated_minutes, second.difficulty) == (90, 3)
    assert all(t.id.startswith("tmp-") for t in (first, second))
    assert len({checked.units[0].id, first.id, second.id, checked.units[1].id}) == 4
    codes = {(w.code, w.temp_id) for w in checked.warnings}
    assert ("SINGLE_WORD_TOPIC", first.id) in codes
    assert ("LONG_TITLE", second.id) in codes
    assert ("EMPTY_UNIT", checked.units[1].id) in codes


def test_unit_numbers_stay_unique_and_in_range() -> None:
    checked = check_tree(
        [RawUnit(2, "A", [T("x y")]), RawUnit(2, "B", [T("y z")]), RawUnit(99, "C", [T("z w")])],
        check_source=False,
    )
    assert [u.unit_number for u in checked.units] == [2, 1, 3]
    assert [w.code for w in checked.warnings].count("UNIT_RENUMBERED") == 2


def test_topic_limit() -> None:
    topics = [T(f"Topic number {i}") for i in range(MAX_TOPICS + 20)]
    checked = check_tree([RawUnit(1, "U", topics)], check_source=False)
    assert len(checked.units[0].topics) == MAX_TOPICS
    assert "TOO_MANY_TOPICS" in [w.code for w in checked.warnings]


def test_no_units_and_topics_not_in_the_source() -> None:
    loose = RawUnit(0, "", [T("Normalization"), T("Quantum entanglement")], "normalization of data")
    checked = check_tree([], loose, check_source=True)
    assert [t.title for t in checked.topics_without_unit] == [
        "Normalization",
        "Quantum entanglement",
    ]
    flagged = [w.temp_id for w in checked.warnings if w.code == "NOT_IN_SOURCE"]
    assert flagged == [checked.topics_without_unit[1].id]
    assert "NO_UNITS_FOUND" in [w.code for w in checked.warnings]


def test_prerequisites_are_checked() -> None:
    unit = RawUnit(1, "U", [T("SQL", T("Joins")), T("Advanced SQL"), T("Triggers"), T("Views")])
    checked = check_tree([unit], check_source=False)
    sql, joins = checked.units[0].topics[0], checked.units[0].topics[0].children[0]
    advanced, triggers, views = checked.units[0].topics[1:]
    kept, warnings = check_prerequisites(
        [
            RawPrerequisite(sql.id, advanced.id, "HELPFUL"),
            RawPrerequisite(sql.id, advanced.id, "REQUIRED"),  # repeat: stronger wins
            RawPrerequisite(advanced.id, triggers.id, "REQUIRED"),
            RawPrerequisite(triggers.id, sql.id, "REQUIRED"),  # loop SQL→Adv→Trig→SQL
            RawPrerequisite(sql.id, joins.id, "REQUIRED"),  # parent and its own subtopic
            RawPrerequisite(views.id, views.id, "HELPFUL"),  # itself
            RawPrerequisite("tmp-999", views.id, "HELPFUL"),  # invented ID
            RawPrerequisite(joins.id, views.id, "SOMETIMES"),  # unknown strength → HELPFUL
        ],
        checked.index,
    )
    assert [(p.from_temp_id, p.to_temp_id, p.strength) for p in kept] == [
        (sql.id, advanced.id, "REQUIRED"),
        (advanced.id, triggers.id, "REQUIRED"),
        (joins.id, views.id, "HELPFUL"),
    ]
    assert sorted(w.message for w in warnings) == [
        "1 suggested prerequisite removed: it linked a topic to its own subtopic or parent.",
        "1 suggested prerequisite removed: it linked a topic to itself.",
        "1 suggested prerequisite removed: it named topics that are not in the draft.",
        "1 suggested prerequisite removed: it would have formed a loop.",
    ]
