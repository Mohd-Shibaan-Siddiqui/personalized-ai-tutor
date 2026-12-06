"""Topic titles: normalization (must match Node's apps/api/src/modules/syllabus/titles.ts,
because MERGE matches topics by it) and cleanup of extracted text.
"""

import re
import unicodedata

MAX_TITLE = 200  # topics.title is varchar(200)

# Leading list markers: "•", "-", "1.", "1.2.3", "a)", "(iv)"… Order matters: "1.2 X"
# must match as "1.2", not as "1." followed by "2 X".
_MARKER = re.compile(
    r"""^\s*(?:
        [•●○◦▪▫■□►▸‣⁃∙·\-–—*+>]+               # bullet characters
      | \d{1,2}(?:\.\d{1,2}){1,3}[.)\]:]?(?=\s) # 1.2  1.2.3  1.2.
      | \(?(?:\d{1,2}|[a-z]|[ivx]{1,5})[.)\]:](?!\d)  # 1.  1)  a)  (iv)
    )\s*""",
    re.IGNORECASE | re.VERBOSE,
)
# Study-time and outcome tags syllabi put after a title: "(8 Hours)", "10 hrs", "[CO2]".
_TAGS = re.compile(
    r"""\s*(?:
        [(\[]?\s*\d{1,3}\s*(?:hours?|hrs?|lectures?|periods?|l)\.?\s*[)\]]?
      | [(\[]\s*co\s*\d+(?:\s*[,&/]\s*co\s*\d+)*\s*[)\]]
    )\s*$""",
    re.IGNORECASE | re.VERBOSE,
)
_FILLER = {"etc", "and", "or", "e g", "i e", "others", "and so on"}


def normalize_title(title: str) -> str:
    """NFKC, lowercase, every run of non-letters/non-digits becomes one space, trimmed.
    Letters and digits of any script are kept (Unicode categories L* and N*), exactly
    like the /[^\\p{L}\\p{N}]+/gu rule in Node.
    """
    text = unicodedata.normalize("NFKC", title).lower()
    out: list[str] = []
    gap = False
    for char in text:
        if unicodedata.category(char)[0] in "LN":
            if gap and out:
                out.append(" ")
            out.append(char)
            gap = False
        else:
            gap = True
    return "".join(out)


def strip_tags(text: str) -> str:
    """Removes trailing study-time / course-outcome tags, repeatedly ("… (CO1) 8 Hrs")."""
    previous = None
    while previous != text:
        previous, text = text, _TAGS.sub("", text)
    return text


def clean_title(text: str) -> str:
    """A list item or heading made into a topic title (may return "" = not a topic)."""
    text = " ".join(text.split())
    text = _MARKER.sub("", text, count=1)
    text = strip_tags(text)
    text = text.strip(" \t.,;:–—-")
    if text.lower().endswith((" etc", " etc.")):
        text = text.rsplit(" ", 1)[0].rstrip(" ,;")
    # Balanced brackets only: a cut-off "(1NF" is cleaned to "1NF".
    if text.count("(") != text.count(")"):
        text = text.replace("(", " ").replace(")", " ")
        text = " ".join(text.split())
    normalized = normalize_title(text)
    if not normalized or normalized in _FILLER:
        return ""
    return text


def shorten(title: str, limit: int = MAX_TITLE) -> str:
    """Cut at a word boundary to fit `limit` characters."""
    if len(title) <= limit:
        return title
    cut = title[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return cut + "…"
