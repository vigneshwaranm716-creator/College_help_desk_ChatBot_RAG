"""RAG core: read documents, split recursively, embed with BGE-M3 (local), store in ChromaDB, search."""
import threading
from pathlib import Path

import chromadb
import pymupdf4llm
from chromadb.config import Settings
from docx import Document
from docx.table import Table
from docx.text.paragraph import Paragraph
from langchain_text_splitters import RecursiveCharacterTextSplitter

BASE = Path(__file__).parent
DOCS = BASE / "docs"
DB_DIR = BASE / "chroma_db"          # ChromaDB stores the vectors here
COLLECTION = "college_docs"
EMBED_MODEL = "BAAI/bge-m3"          # runs on your own computer: free, no API limits
_state = {"model": None, "stamp": None, "db": None}
_load_lock = threading.Lock()

# Recursive splitting: try the biggest natural break first (heading), then paragraph,
# line, sentence, word, and only cut mid-word as a last resort.
splitter = RecursiveCharacterTextSplitter(
    chunk_size=1200,
    chunk_overlap=150,
    separators=["\n## ", "\n### ", "\n\n", "\n", ". ", "? ", "! ", "; ", ", ", " ", ""],
)


def read_docx(path):
    """Paragraphs and tables in their real order; Word headings become Markdown headings."""
    doc = Document(path)
    lines = []
    for child in doc.element.body.iterchildren():
        if child.tag.endswith("}p"):
            para = Paragraph(child, doc)
            if not para.text.strip():
                continue
            style = para.style.name if para.style is not None else ""
            if style.startswith("Heading") or style == "Title":
                lines.append("\n## " + para.text.strip())
            else:
                lines.append(para.text)
        elif child.tag.endswith("}tbl"):
            for row in Table(child, doc).rows:
                lines.append("| " + " | ".join(c.text.strip() for c in row.cells) + " |")
    return "\n".join(lines)


def read_file(path):
    """Return a list of (location, text) for one file."""
    ext = path.suffix.lower()
    if ext == ".pdf":
        # Markdown output keeps headings, lists and tables (fee tables) readable.
        pages = pymupdf4llm.to_markdown(str(path), page_chunks=True)
        return [(f"{path.name}, page {n}", page["text"]) for n, page in enumerate(pages, 1)]
    if ext == ".docx":
        return [(path.name, read_docx(path))]
    if ext in (".txt", ".md"):
        return [(path.name, path.read_text(encoding="utf-8"))]
    return []


def get_model():
    """Load BGE-M3 once. The first run downloads about 2.3 GB."""
    with _load_lock:
        if _state["model"] is None:
            from sentence_transformers import SentenceTransformer
            print(f"Loading {EMBED_MODEL} (first run downloads about 2.3 GB)...")
            model = SentenceTransformer(EMBED_MODEL)
            model.max_seq_length = 1024  # our chunks are far shorter; saves memory
            _state["model"] = model
        return _state["model"]


def embed(texts):
    """One normalised 1024-number vector per text. BGE-M3 needs no query/document prefixes."""
    return get_model().encode(texts, batch_size=16, normalize_embeddings=True,
                              show_progress_bar=len(texts) > 50)


def open_db():
    return chromadb.PersistentClient(path=str(DB_DIR), settings=Settings(anonymized_telemetry=False))


def build_index():
    chunks = []
    for path in sorted(DOCS.rglob("*")):
        if not path.is_file():
            continue
        found = [{"source": where, "text": piece}
                 for where, text in read_file(path) for piece in splitter.split_text(text.strip())
                 if piece.strip()]
        print(f"{path.name}: {len(found)} chunks" if found else
              f"WARNING: no text from {path.name} (unsupported type or scanned image)")
        chunks += found
    if not chunks:
        raise SystemExit("Nothing to index. Add PDF, DOCX or TXT files to docs/")
    # The slow part (embedding) happens first, so the old data stays searchable until the swap.
    vectors = embed([f"{c['source']}\n{c['text']}" for c in chunks])

    db = open_db()
    try:
        db.delete_collection(COLLECTION)
    except Exception:
        pass  # first run: nothing to delete
    col = db.create_collection(COLLECTION, metadata={"hnsw:space": "cosine", "model": EMBED_MODEL})
    for i in range(0, len(chunks), 500):
        part = slice(i, i + 500)
        col.add(
            ids=[f"chunk-{n}" for n in range(len(chunks))[part]],
            embeddings=vectors[part].tolist(),
            documents=[c["text"] for c in chunks[part]],
            metadatas=[{"source": c["source"]} for c in chunks[part]],
        )
    print(f"Done. Indexed {len(chunks)} chunks in {DB_DIR.name}/")


def search(question, k=5):
    """Return the k chunks most similar to the question."""
    store = DB_DIR / "chroma.sqlite3"
    if not store.exists():
        raise RuntimeError("No index found. Run: python ingest.py")
    stamp = store.stat().st_mtime
    if _state["stamp"] != stamp:  # ingest.py ran (in another process), so reconnect to see the new data
        _state.update(stamp=stamp, db=open_db())
    col = _state["db"].get_collection(COLLECTION)
    if (col.metadata or {}).get("model") != EMBED_MODEL:
        raise RuntimeError("Index was built with a different embedding model. Run: python ingest.py")
    found = col.query(query_embeddings=[embed([question])[0].tolist()], n_results=k)
    return [{"source": m["source"], "text": d}
            for d, m in zip(found["documents"][0], found["metadatas"][0])]
