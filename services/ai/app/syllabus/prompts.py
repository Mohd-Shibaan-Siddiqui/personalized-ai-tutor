"""Prompts for syllabus extraction (live mode). Versioned: change PROMPT_VERSION whenever
a prompt changes, so results and evaluations can be traced to the prompt that made them.

The JSON Schema of the expected answer is appended by the provider (ai-architecture
§ 2.6: it goes both into Ollama's `format` and into the prompt text).
"""

from app.llm.untrusted import SOURCE_RULE, source_block

PROMPT_VERSION = "syllabus-extraction-v1"

SYSTEM = (
    "You extract the structure of university course syllabi for a study app. You answer "
    "only with JSON that matches the given schema."
)


def unit_topics_prompt(
    unit_number: int, unit_title: str, unit_text: str, existing_titles: list[str]
) -> str:
    reuse = ""
    if existing_titles:
        listed = "\n".join(f"- {t}" for t in existing_titles[:100])
        reuse = (
            "\nThe student already has these topics. When the syllabus means one of them, "
            f"use exactly the same title:\n{listed}\n"
        )
    return f"""Turn ONE unit of a syllabus into a list of topics with subtopics.

Rules:
- Use only topics that appear in the unit text. Do not add topics from your own knowledge.
- Keep the syllabus wording. Shorten a long sentence to a short title (at most 12 words).
- Items listed under or inside a topic are its subtopics: "Normal forms: 1NF, 2NF" gives
  the topic "Normal forms" with the subtopics "1NF" and "2NF".
- learningObjectives: 1 to 3 short statements that start with a verb ("Explain …").
- estimatedMinutes: study time for a student learning it for the first time (10–600).
- difficulty: 1 (easy) to 5 (hard), for an average student of this course.
- Do not include book titles, hours, marks or course outcome codes (CO1).
- {SOURCE_RULE}
{reuse}
Unit {unit_number}: {unit_title or "(no title)"}
{source_block(unit_text)}
"""


def unit_boundaries_prompt(numbered_lines: str) -> str:
    return f"""This syllabus has no lines like "Unit 1" or "Module 2". Find its units (the
main parts it is divided into, usually 3 to 8) by reading the lines below.

Rules:
- firstLine is the number of the line where the unit starts (its heading).
- Units are in the order of the document, so firstLine increases.
- If the text has no clear parts, return an empty list.
- {SOURCE_RULE}

Lines (number: text):
{source_block(numbered_lines)}
"""


def prerequisites_prompt(topic_lines: str) -> str:
    return f"""Below are the main topics of one course, each with an ID. Suggest which topics
a student must learn BEFORE others.

Rules:
- Use only the IDs listed. Never invent IDs.
- topicId needs requiresTopicId first. REQUIRED: it can't be understood without it.
  HELPFUL: it is easier with it.
- Suggest only clear, important links (at most 2 per topic). An empty list is fine.
- {SOURCE_RULE}

Topics (ID: title):
{source_block(topic_lines)}
"""
