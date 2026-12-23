# College chatbot with RAG (HTML, CSS, JavaScript + Gemini + BGE-M3 + ChromaDB)

## Run
1. Put your key (https://aistudio.google.com/apikey) in `.env`. It may be a hidden file.
2. `pip install -r requirements.txt`
3. Put your college's PDF, DOCX or TXT files in `docs/`, then run `python ingest.py` (creates the `chroma_db/` folder)
   The first run downloads the BGE-M3 embedding model (about 2.3 GB, once). It needs about 3 GB of free RAM.
4. `python app.py`, then open http://localhost:5000
   (Opening index.html by double-clicking will not work; the server is needed.)

## Customise
- `docs/`: college documents (the bot answers only from these). Re-run `python ingest.py`
  after any change. Add public documents only. Scanned PDFs need OCR first.
- College name: `COLLEGE_NAME` in `.env` and `data-college` in `static/index.html`
- Quick buttons: `QUICK` in `static/chatbot.js`

## Put it on the college website
1. Host this folder on a Python host with HTTPS. Use a production server,
   e.g. `pip install gunicorn` then `gunicorn --threads 8 app:app` (Linux).
   Set the `.env` values in the host's environment settings.
2. Set `ALLOWED_ORIGIN` to your college website's address.
3. Add to your site's pages:
   `<script src="https://YOUR-SERVER/chatbot.js" data-college="Your College" defer></script>`

## Notes
- Chat history is saved only in the student's own browser (latest 30 chats).
  On shared computers, students should delete their chats.
- The request limit is per IP and resets on restart. Behind a host's proxy,
  all users may appear as one IP, so adjust `LIMIT` or add Werkzeug's `ProxyFix`.

## How the RAG part works
- Documents are read (PDF tables and Word tables are kept as tables) and split **recursively**:
  at headings first, then paragraphs, lines, sentences and words, about 1200 characters per chunk.
- Chunks are turned into vectors by **BGE-M3**, which runs on your own computer (no embedding API, no limits).
- Vectors are stored in **ChromaDB** (the `chroma_db/` folder). Gemini is used only to write the final answer.
- If you change the embedding model or chunk settings in `rag.py`, run `python ingest.py` again.
