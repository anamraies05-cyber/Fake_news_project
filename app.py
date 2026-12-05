import sqlite3
from datetime import datetime, timedelta, timezone

import requests
import streamlit as st
import torch
from transformers import AutoTokenizer, AutoModelForSequenceClassification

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
    tokenizer = AutoTokenizer.from_pretrained("anamcodes/fake-news-bert")
    model = AutoModelForSequenceClassification.from_pretrained("anamcodes/fake-news-bert")
    model.eval()
    return tokenizer, model


tokenizer, model = load_model()

st.title("📰 Fake News Detector")
st.write("Type or paste a news statement. The BERT model will guess if it looks real or fake.")

text = st.text_area("News statement", height=150)

if st.button("Check"):
    if not text.strip():
        st.warning("Please type a statement first.")
    else:
        inputs = tokenizer(text, return_tensors="pt", truncation=True, max_length=128)
        with torch.no_grad():
            probs = torch.softmax(model(**inputs).logits, dim=1)[0]
        real = float(probs[0]) * 100
        fake = float(probs[1]) * 100

        if fake > real:
            verdict = "FAKE"
            st.error(f"Looks FAKE (model score {fake:.1f}%)")
        else:
            verdict = "REAL"
            st.success(f"Looks REAL (model score {real:.1f}%)")

        st.progress(int(fake), text=f"Fake: {fake:.1f}%")
        st.progress(int(real), text=f"Real: {real:.1f}%")

        now = datetime.now(timezone(timedelta(hours=5, minutes=30)))
        run_query(
            "INSERT INTO results (statement, verdict, fake, real, created_at) VALUES (?, ?, ?, ?, ?)",
            (text, verdict, fake, real, now.strftime("%Y-%m-%d %H:%M")),
        )

if st.button("Find fact-checks"):
    if not text.strip():
        st.warning("Please type a statement first.")
    else:
        try:
            r = requests.get(
                "https://factchecktools.googleapis.com/v1alpha1/claims:search",
                params={"query": text, "languageCode": "en", "pageSize": 5},
                headers={"X-goog-api-key": st.secrets["FACTCHECK_KEY"]},
                timeout=10,
            )
            r.raise_for_status()
            claims = r.json().get("claims", [])
            if not claims:
                st.info("Inconclusive: no fact-check found.")
            for c in claims:
                for rev in c.get("claimReview", []):
                    st.write("**Claim checked:**", c.get("text"))
                    st.write("Rating:", rev.get("textualRating"))
                    st.write(rev.get("publisher", {}).get("name"), rev.get("url"))
        except Exception:
            st.warning("Evidence check is not available right now.")

st.subheader("Recent checks")
rows = run_query("SELECT created_at, statement, verdict FROM results ORDER BY id DESC LIMIT 10")
if rows:
    st.table([{"Time": r[0], "Statement": r[1], "Result": r[2]} for r in rows])
else:
    st.write("No checks yet.")

st.caption("Note: this model learns the style of fake claims. It does not check facts, so it can be wrong.")
