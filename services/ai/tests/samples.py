"""Sample syllabi for the tests: two text files in tests/fixtures/syllabi, and a PDF that
is generated here (so its structure is visible in code: sizes, bold, indentation).
"""

from dataclasses import dataclass
from pathlib import Path

import pymupdf

SYLLABI = Path(__file__).parent / "fixtures" / "syllabi"


@dataclass(frozen=True)
class PdfLine:
    text: str
    size: float = 10
    bold: bool = False
    x: float = 72


def write_pdf(path: Path, pages: list[list[PdfLine]]) -> Path:
    document = pymupdf.open()
    for lines in pages:
        page = document.new_page()
        y = 72.0
        for line in lines:
            y += line.size * 1.7
            page.insert_text(
                (line.x, y), line.text, fontsize=line.size, fontname="hebo" if line.bold else "helv"
            )
    document.save(path)
    document.close()
    return path


# Bullets are "·" at both levels, so nesting must come from the indentation. (PyMuPDF's
# built-in fonts can't encode "•" or "–"; many real PDFs also give "·" for bullets.)
DATA_STRUCTURES: list[list[PdfLine]] = [
    [
        PdfLine("Data Structures and Algorithms", 16, bold=True),
        PdfLine("Course code: CS-201    Credits: 4"),
        PdfLine("Unit 1: Arrays and Linked Lists", 12, bold=True),
        PdfLine("· Arrays: representation, operations, two-dimensional arrays"),
        PdfLine("· Linked lists"),
        PdfLine("· Singly linked lists", x=90),
        PdfLine("· Doubly and circular linked lists", x=90),
        PdfLine("· Applications: polynomial addition, sparse matrices"),
        PdfLine("Unit 2: Stacks and Queues", 12, bold=True),
        PdfLine("· Stacks: push and pop operations, array and linked implementations,"),
        PdfLine("applications in expression evaluation", x=82),
        PdfLine("· Queues (circular queue, deque, priority queue)"),
        PdfLine("Unit 3: Trees", 12, bold=True),
        PdfLine("· Binary trees: traversals, threaded binary trees"),
        PdfLine("· Binary search trees"),
        PdfLine("· Insertion and deletion", x=90),
        PdfLine("· AVL trees", x=90),
        PdfLine("· Heaps and heap sort"),
    ],
    [
        PdfLine("Unit 4: Graphs", 12, bold=True),
        PdfLine("Graph representation, Breadth-first search, Depth-first search."),
        PdfLine("Shortest paths: Dijkstra's algorithm, Bellman-Ford algorithm."),
        PdfLine("Minimum spanning trees (Prim's algorithm, Kruskal's algorithm)."),
        PdfLine("Text Books", 12, bold=True),
        PdfLine("1. Mark Allen Weiss, Data Structures and Algorithm Analysis in C"),
    ],
]
