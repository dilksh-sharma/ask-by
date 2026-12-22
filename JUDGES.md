# Trying Ask By

Ask By shows the last day you can still cancel a contract that renews by itself, or ask for more time on a project that ends on a date. It then checks whether the Jira work you need first will be done by that day. It doesn't just trust the due dates: it checks them against how late this project's work really finished before, judged by each item's first due date.

You need to be a site admin. Everything here uses made-up sample agreements, and one button removes them. There are no keys to enter and no outside accounts.

**Core demo: steps 1 to 4, about 5 minutes.** Steps 5 to 7 are optional.

## 1. Install (1 minute)

Open the [install link](https://developer.atlassian.com/console/install/5820f984-4d46-451d-9d66-0410a280cba7?signature=AYABeAQwxsqus27Xmw%2F5wsw%2Fs7IAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBV%2F11C6GGj%2BVPlKdAeOH19QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDG1tEZmHpm5VmO39VQIBEIA7OgPzFTKSqaHnV5gadyd9%2BNqvaonV1nce85GtwxVScV%2FAgLzBvv7QRDARKLN9ibTr8hRj2WIzPJvki1kAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgERwmBBSjVUFjALUZKB6uMTAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM1Nbx4iXCBmGK2s6CAgEQgDutNVw7NyQaUsdHDSWuuLxMd4UAnowxgPksQSdE4FyfMI%2Fg0b%2BkX6%2F0Iz%2B3wMsdvvwSnpT0fAxK0%2Bk31gAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAU7GHLmYYmKopMcrrZQuoJQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxufRX295geMLnRTJMCARCAO2cdqaoECZwRQ3dLWYBP1ftfuyAyShsxDJ9hhPNailktyLc%2BVT0hNQm2zba1w7T1skJh9%2FfwV4qML7zqAgAAAAAMAAAQAAAAAAAAAAAAAAAAANq4NhQRmZHyI7Qjzri%2BUJj%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIsKHjyJsB4HCmKFtFhmMZFCwT6%2Bhbvm%2F52kD6CyY5%2B90QcBh77gW4eoPuX1l73rTzzQ%2FbcasyMd56EEfUeC8kXFEI%3D&product=jira), choose your site and click **Install**.

## 2. Load the samples

1. Open **Apps > Ask By** in the Jira sidebar.
2. Under *Put sample agreements in*, keep the suggested project and click **Load sample agreements**. Ask By suggests a business project such as Legal, and only lists projects where you can create and delete work items. It takes about 20 seconds.

This adds 5 made-up agreements and 19 work items, 11 of them already finished. A box at the top, *Try the samples in three steps*, follows this guide.

## 3. The main story (2 minutes)

1. Click **Helpdesk software**. Its Jira dates finish 2 days before the last day to cancel, so a normal reminder would say all is well. Ask By says *Likely to finish late*: only 2 of the project's last 11 finished items would have made it with that little room.
2. Open **How past work went**. Each finished item shows its **first due date** and how late it really was. Three show *Moved to …*: they look on time in Jira only because someone moved the date.
3. Under **What if it slips?**, click **3 weeks later**. It shows what happens if the work slips. Nothing in Jira changes.
4. Under **Make it fit**, Ask By names the 2 work items that have to finish sooner and the dates to aim for. It allows enough room that 10 of the 11 past items would have made it. Click **Change these dates in Jira** and confirm. The status turns to *Work fits*.
5. Under **What do you want to do?**, click **Ask for a shorter renewal** and type a reason. Ask By writes the letter from the stored dates and your words. Nothing is sent: you copy it and send it yourself.

The other samples show the other cases: *Design tool licences* is already too late to cancel, *Office cleaning* says when to start switching, *Soil carbon research grant* is a grant that ends on a date, where you ask for more time instead of cancelling, and *Clinic website rebuild* is fine.

## 4. In Jira itself (1 minute)

1. Open any work item linked to Helpdesk software (the tour box names one) and choose **Ask By** from its apps button above the description. The panel gives the same answer, with the same *What if it slips?* check.
2. Click **Show the work that needs action in Jira** at the bottom of the Ask By page. Ask By puts a field on linked work items, so ordinary Jira search works: `askByStatus = "likely-late" AND statusCategory != Done`, or `askByLastDay <= 14d`.
3. When the answer turns bad, Ask By comments on the work item that causes it: straight after a date change, or in the daily check. It reminds again 7 days and 1 day before the last day, and never repeats the same warning within a week. On a new install, the first comment can take up to a day.

## 5. Optional: the Ask By agent in Rovo

Open **Ask Rovo**, click the agent name at the top of the chat, search for **Ask By** and choose it. Try:

- *Which contracts renew soon, and can we still cancel?*
- *Will the helpdesk work be done in time? If not, fix the dates.* The agent names the items and dates, asks first, and Rovo shows a review card before anything changes. Click **Confirm selected**.
- Paste a contract and ask it to add it, for example: *Add this contract to the Legal Team project. Call it Survey tool, with Example Surveys Ltd: "This Agreement commences on 1 March 2026 and continues for an initial term of twelve (12) months. Thereafter it shall automatically renew for successive periods of twelve (12) months, unless either party gives the other not less than thirty (30) days' written notice of non-renewal before the end of the then-current term. The Customer shall pay an annual subscription fee of $12,000."* It quotes the sentence behind each date and saves nothing until you agree.

The agent calls the same tested code as the page, so the dates always match. The AI passes on the contract's words, and the code works out the days.

## 6. Optional: Atlassian search (Teamwork Graph, needs an organization admin)

1. At admin.atlassian.com, open **Connectors > All connectors > Add connector**, choose **Ask By agreements**, give it a name and click **Connect**.
2. In Ask By, open an agreement, click **Edit agreement**, tick **Let everyone on this site find it in Rovo and Search** and save. Ask By shares the name, who it is with, the dates and the status, never the cost.
3. After a few minutes, search for the agreement's name from the search bar, or ask Rovo when it can still be cancelled.

## 7. Optional: MCP tools (needs a site admin)

1. Atlassian keeps app tools off by default. At admin.atlassian.com, open **Apps > Sites**, your site, **Connected apps**, then **View app details** for Ask By. At the bottom, under **Tools**, click **Enable tools**.
2. Add the server to an MCP client, for example Claude Code:
   `claude mcp add --transport http ask-by https://mcp.atlassian.com/forge/5820f984-4d46-451d-9d66-0410a280cba7`
3. Run `/mcp`, sign in, and ask which contracts can still be cancelled.

If a tool answers *User consent required*, use the Ask By agent in Rovo once (step 5) and try again. This is a known Atlassian issue.

## Cleaning up

Click **Remove sample agreements** at the bottom of the Ask By page. It deletes the sample agreements and the work items it created, and nothing else.

Something not working? https://github.com/dilksh-sharma/ask-by-support/issues

Ask By is a planning aid, not legal advice. The signed contract always comes first.
