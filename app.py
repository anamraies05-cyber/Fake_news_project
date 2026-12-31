import re
import sqlite3
from datetime import datetime, timedelta, timezone

import requests
import streamlit as st
import torch
from transformers import AutoTokenizer, AutoModelForSequenceClassification, pipeline

st.set_page_config(page_title="Fake News Detector", page_icon="📰")

DB = "history.db"


def run_query(sql, params=()):
    con = sqlite3.connect(DB)
    with con:
        rows = con.execute(sql, params).fetchall()
    con.close()
    return rows


run_query("""CREATE TABLE IF NOT EXISTS results (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    statement TEXT,
    verdict TEXT,
    fake REAL,
    real REAL,
    created_at TEXT)""")


@st.cache_resource
def load_model():
    tokenizer = AutoTokenizer.from_pretrained("sakshipatill1/fake-news-bert-welfake")
    model = AutoModelForSequenceClassification.from_pretrained("sakshipatill1/fake-news-bert-welfake")
    model.eval()
    return tokenizer, model


@st.cache_resource
def load_nli():
    return pipeline("text-classification", model="cross-encoder/nli-MiniLM2-L6-H768")


STOP = {"a", "an", "the", "is", "was", "are", "were", "in", "of", "on", "at",
        "to", "and", "he", "she", "it", "by", "for", "with", "has", "have", "had", "be", "been"}


def words(s):
    return set(re.findall(r"\w+", s.lower())) - STOP


def bert_check(text):
    tokenizer, model = load_model()
    inputs = tokenizer(text, return_tensors="pt", truncation=True, max_length=256)
    with torch.no_grad():
        probs = torch.softmax(model(**inputs).logits, dim=1)[0]
    real = float(probs[0]) * 100
    fake = float(probs[1]) * 100

    if fake > real:
        verdict = "FAKE"
        st.error(f"BERT: looks FAKE (model score {fake:.1f}%)")
    else:
        verdict = "REAL"
        st.success(f"BERT: looks REAL (model score {real:.1f}%)")

    now = datetime.now(timezone(timedelta(hours=5, minutes=30)))
    run_query(
        "INSERT INTO results (statement, verdict, fake, real, created_at) VALUES (?, ?, ?, ?, ?)",
        (text, verdict, fake, real, now.strftime("%Y-%m-%d %H:%M")),
    )


def fact_check(text):
    r = requests.get(
        "https://factchecktools.googleapis.com/v1alpha1/claims:search",
        params={"query": text, "languageCode": "en", "pageSize": 5},
        headers={"X-goog-api-key": st.secrets["FACTCHECK_KEY"]},
        timeout=10,
    )
    r.raise_for_status()
    claims = r.json().get("claims", [])
    if not claims:
        st.info("No published fact-check found.")
    else:
        st.caption("Related fact-checks. Each rating applies to the claim shown, not to your statement.")
    for c in claims:
        for rev in c.get("claimReview", []):
            st.write("**Claim checked:**", c.get("text"))
            st.write("Rating:", rev.get("textualRating"))
            st.write(rev.get("publisher", {}).get("name"), rev.get("url"))


def wiki_check(text):
    r = requests.get(
        "https://en.wikipedia.org/w/api.php",
        params={"action": "query", "format": "json", "generator": "search",
                "gsrsearch": text, "gsrlimit": 10, "prop": "extracts",
                "exintro": 1, "explaintext": 1},
        headers={"User-Agent": "StudentProject/1.0"},
        timeout=10,
    )
    r.raise_for_status()

    # 1) saari lines jama karo
    sents = []
    for p in r.json().get("query", {}).get("pages", {}).values():
        if words(p["title"]) <= words(text):
            sents += re.split(r"(?<=\.)\s+", p.get("extract", ""))

    # 2) statement se milti lines pehle rakho
    sents.sort(key=lambda s: -len(words(text) & words(s)))

    # 3) jo lines statement se related nahi hain unhe hata do
    key = words(text)
    sents = [s for s in sents if len(key & words(s)) >= max(2, len(key) // 2)]

    # 4) top 5 lines NLI model ko do
    verdict, best, proof = "INCONCLUSIVE", 0.8, ""
    for s in sents[:5]:
        res = load_nli()({"text": s, "text_pair": text}, top_k=1)[0]
        label = res["label"].lower()
        if label in ("entailment", "contradiction") and res["score"] > best:
            verdict = "SUPPORTED" if label == "entailment" else "CONTRADICTED"
            best, proof = res["score"], s

    st.subheader(f"Wikipedia check: {verdict}")
    if proof:
        st.write("Evidence:", proof)
    st.caption("Automated check. It can be wrong, so read the evidence.")


st.title("📰 Fake News Detector")
st.write("Type a news statement. BERT checks the writing pattern; the other buttons look for evidence.")

text = st.text_area("News statement", height=150).strip()

col1, col2, col3 = st.columns(3)
check = col1.button("Check (BERT)")
facts = col2.button("Find fact-checks")
wiki = col3.button("Verify with Wikipedia")

if (check or facts or wiki) and not text:
    st.warning("Please type a statement first.")
elif check:
    bert_check(text)
elif facts:
    try:
        fact_check(text)
    except Exception:
        st.warning("Fact-check search is not available right now.")
elif wiki:
    try:
        wiki_check(text)
    except Exception:
        st.warning("Wikipedia check is not available right now.")

st.subheader("Recent checks")
rows = run_query("SELECT created_at, statement, verdict FROM results ORDER BY id DESC LIMIT 10")
if rows:
    st.table([{"Time": r[0], "Statement": r[1], "Result": r[2]} for r in rows])
else:
    st.write("No checks yet.")
