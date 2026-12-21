# Ask By

**Your plan says you'll cancel in time. Your history says you won't.**

A software contract renews on 10 April. The notice period is 90 days, so the last day to cancel is really 10 January. The team plans to leave, but moving to the new tool takes until February, and nobody puts those two dates side by side. The contract renews for another year.

Trackers remind you of the date. Ask By reads the Jira work that has to be finished first, compares it with how late your past work really finished, and tells you whether you will make it.

> **Your plan says you'll make it, but your past work says you won't. The last day to cancel is Sunday 10 January 2027.**
> The plan finishes on 8 Jan 2027, 2 days before the last day to cancel. Only 2 of the last 11 finished items would have made it with that much room. Past work in this project usually finished 12 days late (9 of the last 11 items were late). That would make it 20 Jan 2027, 10 days too late.
> If nobody gives notice, it renews on 10 Apr 2027 for another 12 months ($48,000).

## Who it helps

| If nobody does anything | Examples | Who deals with it | What Ask By tells them |
|---|---|---|---|
| **It renews by itself** | Software, suppliers, leases, support plans | IT, operations, finance, small-business owners | The last day to cancel, and whether the replacement or review will be done by then |
| **It ends on a date** | Client projects, grants, permits | Agencies, project managers, research teams | The last day to ask for more time, before the deadline itself |

## What it does

- **Checks the plan against your history.** Jira knows when each finished item was due and when it was really done. Ask By takes the middle value of the last 50 and warns you while the plan still looks fine. Every item behind the number is listed. With fewer than 8, it says nothing.
- **Shows its track record.** Ask By tests the estimate on your own finished work, predicting each item from the others only. In the sample, due dates were off by 11 days on average and the estimate by 4. It shows this only when the estimate does better.
- **Works in Jira search.** Linked work items carry the answer, so filters, boards, dashboards and automation can use it: `askByStatus = "likely-late" AND statusCategory != Done`, or `askByLastDay <= 14d`. Values are `late`, `likely-late`, `too-late`, `start-now`, `decide` and `ok`.
- **Reads the contract.** Paste the text and it fills in the renewal date, notice period, length, cost and address, each with the sentence it came from. Anything that could be read two ways is left for you. This happens in your browser with fixed patterns, not AI, and works on English text.
- **The day to start.** Say how long switching would take, and it counts back from the last day to cancel. Once the work has dates in Jira, those dates take over.
- **One board.** Solid bar: time left to speak up. Hatching: it still runs, but it is too late. Red line: work that finishes too late. At the top: how much money renews by itself if nobody speaks.
- **A panel on each work item** with the same answer, and a "What if it slips?" trial that changes nothing in Jira.
- **Make it fit.** When work finishes too late, Ask By lists the work items, how much sooner each must finish, and the date to aim for, with room for your usual delay. Adjust the dates with the people doing the work, see the result, then change them in Jira with one confirmed click.
- **A decision, not just a reminder.** Cancel it, ask for a shorter renewal, or keep it on purpose. If you cancel and the work would finish after the service stops, it warns you about that too.
- **The letter.** Written from the stored dates and your own words. You send it. Ask By then shows it as unconfirmed until the supplier says yes in writing.
- **Warnings in Jira**, on the work item that causes the problem, and again 7 days and 1 day before the last day.
- **Rovo agent and MCP server** with four read-only actions: list agreements, check one, try a date, draft a letter.
- **Teamwork Graph connector**, so people can find shared agreements in Rovo and Search.

## Does it hold up on real work?

We tested it on 3,213 finished work items from 28 projects on three public Jira sites (Atlassian, MongoDB and MariaDB). Each item was checked using only work finished before it.

| With 2 days to spare, Ask By would have said | What really happened | Items |
|---|---|---|
| 29% make it | 37% did | 201 |
| 67% make it | 70% did | 1,022 |
| 82% make it | 80% did | 1,498 |
| 94% make it | 87% did | 492 |

- When a project's history ran late, the next item was late **66%** of the time. Otherwise it was **24%**.
- **What it can't do:** it did not predict the exact finish day better than the due date did. So treat the likely finish as a warning, not a promise.
- These are public software trackers, not business teams, and most of the late-running history comes from a few projects. The script is in `research/backtest.py`.

## Try it in 5 minutes

You need a Jira site where you administer a project that has the **Due date** field. Rovo is only needed for step 6.

| Step | Do this | You should see |
|---|---|---|
| 1 | Open **Apps > Ask By**, pick a project and choose **Load sample agreements** | Five made-up agreements, with dates counted from today. Choose a project with little finished work, so the sample history decides the result |
| 2 | Open **Helpdesk software** | The plan finishes 2 days early, but past work ran 12 days late, so it is **Likely to finish late**. Open **How past work went** to see the items |
| 3 | Under **Make it fit**, choose **Change these dates in Jira** and confirm | The status changes to **Work fits**, and both work items have new due dates in Jira |
| 4 | In Jira, open **Move patient forms and launch** and move its due date three weeks later | After a few seconds, a comment from Ask By: ask for more time, and by when |
| 5 | Back in Ask By, choose **Add an agreement**, then **Try a sample contract** | The dates, notice and cost filled in, each with the sentence it came from |
| 6 | In Rovo, pick the **Ask By** agent and ask "Which contracts renew soon, and can we still cancel?" | The same dates as the board, and the reason for each |

**Remove sample agreements** deletes the samples and their work items, and nothing else.

**What is real and what is made up:** the sample companies, contracts, costs and finished work are invented. The Jira work items, due dates, comments, date rules and letters are real, and sample agreements go through the same code as your own.

## Notice periods

You enter the notice as the contract states it, in days or in months. The difference matters: for a renewal on 31 May 2027, 3 months is 28 February and 90 days is 2 March.

US research grants have published rules, so those are built in with their sources:

| Grant | Route | Ask at least | Source |
|---|---|---|---|
| US federal | One-time extension, up to 12 months | 10 calendar days before the end | [2 CFR 200.308(g)(2)](https://www.ecfr.gov/current/title-2/subtitle-A/chapter-II/part-200/subpart-D/section-200.308) |
| US federal | With agency approval | 10 calendar days before the end | 2 CFR 200.308(f)(10) |
| NSF | Grantee-approved, up to 12 months | 10 calendar days before the end | [PAPPG 24-1, VI.D.3.c(1)](https://www.nsf.gov/policies/pappg/24-1/ch-6-nsf-awards) |
| NSF | NSF-approved | 45 days before the end | PAPPG 24-1, VI.D.3.c(2) |

The signed contract always comes first. Ask By is a planning aid, not legal advice.

## Choices worth knowing

- **No AI decides a date.** Dates, statuses and letters come from plain, tested code. Rovo passes on the answer and the reason.
- **No false all-clear.** If work has no date, or you aren't allowed to see it, the answer is "Can't tell yet".
- **An unanswered request doesn't count as safe.** Asking for a shorter renewal does not stop the old one, so warnings return as the last day gets close.
- **Your permissions apply.** Screens and Rovo read Jira as you. Restricted work is counted, never named.
- **Costs stay in the project.** Anyone who can open the Jira project can see them. They are never put in comments or sent to Teamwork Graph.
- **Sharing is off by default**, for each agreement.
- **No outside servers.** Everything runs and is stored on Atlassian Forge.

## Try it without Jira

```
npm install
npm run dev
```

Open the address it prints. Add `?panel=LAB-2` for the work item panel, `?dark` for the dark theme or `?empty` for a fresh start. The preview runs the real backend against a small fake Jira in `dev/`.

`npm run check` runs the type check, the tests and the production build.

## Install on a Jira site

Needs Node 22.23.4+, 24.22.1+ or 26.12.1+.

```
npm install -g @forge/cli
forge login
forge register "Ask By"
npm install
npm run check
forge lint
forge deploy
forge install
```

Then open **Apps > Ask By** and choose **Load sample agreements**. To turn on search, an admin connects **Ask By agreements** under **Apps > Connected apps**, and you tick the sharing box on an agreement.

To use Ask By's tools from another AI app over MCP, an admin has to switch them on, because Atlassian keeps them off by default. In admin.atlassian.com, open **Apps > Sites**, your site, **Connected apps > Ask By > Details**, scroll down to **Tools**, and enable **Expose tools to MCP-compatible apps**. Then connect to `https://mcp.atlassian.com/forge/5820f984-4d46-451d-9d66-0410a280cba7`. The Ask By agent in Rovo doesn't need this.

## Limits

- The history check is a pattern, not a promise. It covers the whole project, and if people move a due date later in Jira, the original delay is hidden, so real delays can be longer.
- The contract reader takes pasted text, not files, and can miss unusual wording. Check each value against its sentence. It is not legal advice.
- An agreement covers one Jira project, and follows linked work items and the items directly inside them.
- Weekends are handled; public holidays are not.
- Ask By counts from the date you enter. Some contracts count from when notice is received, so send it early.
- If two people save the same agreement at the same moment, the last save wins.
