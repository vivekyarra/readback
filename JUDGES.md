# Readback: the 60-second tour

**Live site:** https://readback-crew.netlify.app · no login, nothing to install.

1. **Open the site** and click **Run a shift briefing — 60 seconds**. You get your own private crew: four simulated workers (Spanish, Tagalog, Nepali, Vietnamese) plus a slot for **you**.
2. **Click Check & send.** Watch four stages run live: Claude splits the instruction into points and translates them; Gemini translates them back **blind** and GPT compares the meaning; Netlify Database creates a link per worker. A translation that drifted is shown as **↻ Fixed**. Click a cell to see the original, the translation and the blind back-translation side by side.
3. **Look at the crew board.** Two workers nodded but didn't understand: **Ramón** thinks aisle 4 is *nearby*, not *closed*, and **Arjun** thinks gloves are only for spills. Click Ramón to see his answer, its English rendering, and **both graders' verdicts** with the quote they relied on.
4. **Click Send clarification.** A targeted Spanish fix and a new question go out; Ramón answers again and clears. Two-provider agreement is required to clear any point.
5. **Be a worker.** Scan the QR code (or click **Open link**) on the "You" card, pick any language, and answer the questions in your own words. Your card updates on the board within seconds.
6. **Check the proof.** **Ledger**: per-point matrix plus a hash chain that re-verifies on every load. **Insights**: "phrasing that fails" by language (SQL views over 30 days of labeled synthetic history plus your session). **Under the hood**: every model call with provider, latency, tokens and credits, and what breaks without each Netlify service.

Want to try your own? Click **New briefing** and write any workplace instruction (kitchen, site, ward). Vague words like "later" or "the usual spot" get flagged before anything is sent.
