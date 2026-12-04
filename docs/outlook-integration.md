# Outlook calendar and inbox

Workbench can connect one Microsoft 365 work or school account and show today's default Outlook calendar in Mission Control. The widget uses the computer's local date and time zone. It shows recurring occurrences, all-day events, today's next timed event and its countdown, unanswered invitations, and supported Outlook and Teams links. The Study keeps its own profile and does not expose the work calendar.

## Connect a work account

1. Use an organisation-approved app registration in the Microsoft Entra admin center. For a single-tenant pilot, select **Accounts in this organizational directory only**.
2. Add the **Mobile and desktop applications** platform and register the custom redirect URI `http://localhost/workbench/outlook`.
3. Add the **Microsoft Graph** delegated permission `Calendars.Read`. Workbench also requests `offline_access` to renew the connection. Depending on the organisation's consent policy, an administrator may need to approve the app and its access.
4. In **Workbench → Mission Control → Outlook calendar**, enter the registration's **Application (client) ID**. Enter the **Directory (tenant) ID** for a single-tenant registration. Leave the directory ID blank for a multitenant work-account registration. Select **Connect Outlook** and complete the sign-in in your browser.
5. Compare today's times and recurring or all-day events with the default calendar in Outlook. Test **Open in Outlook** and **Join meeting** on an applicable event.

The desktop registration uses a public client and PKCE. A client secret is unnecessary. See [Microsoft desktop app registration](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration), [redirect configuration](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) and [Entra consent policies](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies).

## Respond to invitations

Add Microsoft Graph delegated permissions `Calendars.ReadWrite` and `User.Read` to the Entra app registration and obtain consent where your organisation requires it. After connecting the calendar, choose **Enable invitation responses** and select the work account to use for calendar actions. Calendar connections use read-only permissions until you enable responses.

The calendar shows invitations awaiting a response today or in the next seven days. Review the organiser, meeting time, account, and overlapping busy events from your default calendar. Choose **Accept**, **Tentative**, or **Decline**, and choose whether Outlook should notify the organiser. Workbench submits only when you select **Submit response**.

Workbench shows a recorded response after reading it back from Microsoft Graph. Outlook can acknowledge a request before the calendar changes, and a declined invitation can disappear from the calendar. In those cases, check the invitation in Outlook if confirmation remains pending. Workbench keeps an encrypted record of attempted responses to prevent accidental repeat submissions while the meeting is still upcoming. [Accept an event](https://learn.microsoft.com/en-us/graph/api/event-accept?view=graph-rest-1.0), [tentatively accept an event](https://learn.microsoft.com/en-us/graph/api/event-tentativelyaccept?view=graph-rest-1.0), and [decline an event](https://learn.microsoft.com/en-us/graph/api/event-decline?view=graph-rest-1.0).

## Connect an inbox

In the same Entra app registration, add Microsoft Graph delegated permissions `Mail.ReadWrite` and `User.Read` and obtain the organisation’s consent where required. Open **Workbench → Mission Control → Outlook inbox**, enter the client ID and directory ID, and select **Connect inbox**. The inbox has its own connection and consent, so a calendar-only account continues to require just calendar access. Check the mailbox address in the widget after sign-in.

Use **Recent** or **Unread** and expand a row for the sender, received time, and preview. **Open in Outlook** uses the message’s Outlook web link. **Mark read** and **Mark unread** change the message in your Outlook inbox after Microsoft confirms the action. Verify this with a test message in Outlook during the account smoke test. [List inbox messages](https://learn.microsoft.com/en-us/graph/api/mailfolder-list-messages?view=graph-rest-1.0) and [update a message](https://learn.microsoft.com/en-us/graph/api/message-update?view=graph-rest-1.0).

## Data and behaviour

- Electron main receives the authorization code over an ephemeral IPv4 loopback listener and validates the callback state. It exchanges the code and uses the work account's delegated permissions. The refresh token is encrypted with Electron Safe Storage in the Workbench profile. Access tokens stay in process memory.
- Main reads Microsoft Graph's paginated [calendar view](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview?view=graph-rest-1.0). A failed refresh keeps the last successful same-day snapshot with an error and its last sync time. Calendar events are cached in memory and released on disconnect or app exit. The widget refreshes about once a minute while open and supports manual refresh.
- **Disconnect Outlook** clears the local credential and cached events. Organisation-managed consent is controlled in Microsoft Entra.
- Workbench fetches at most 15 recent and 15 unread inbox summaries per refresh. It keeps the provider’s plain-text previews and message links in memory. Refreshes run about once a minute while the widget is open, with a manual refresh available. **Disconnect inbox** clears its credential and summaries. The inbox and calendar can refresh independently.
- Calendar reads use the default calendar and inbox reads use the Inbox folder. Multiple connected inboxes and cross-calendar conflict checks are later work.

Automated coverage uses simulated Microsoft responses. A smoke test against the intended work tenant remains necessary to confirm consent, live data, mailbox updates and invitation responses with a test invitation.
