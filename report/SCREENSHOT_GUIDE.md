# Dashboard screenshot steps

## Clean start

From the repository root in Terminal:

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
streamlit run ui/app.py
```

If `.venv` already exists, skip the `venv` creation line. Open the printed Local URL, usually `http://localhost:8501/`, and choose a JOB query from the sidebar.

## Capture each tab on macOS

For each capture, click the named tab in the dashboard, press **Shift-Command-5**, select **Capture Selected Window**, click the browser window, then choose **Save** and select `report/figs/` as the destination. Use these filenames:

- Plans tab → `plans.png`
- Pruning tab → `pruning.png`
- Estimates tab → `estimates.png`
- Raw logs tab → `raw-logs.png`

Keep the same query selected for the four captures, or repeat the set for other queries.
