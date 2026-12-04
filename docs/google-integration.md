# Gmail and Google Calendar in Workbench

Workbench connects directly to your Google account. You can continue to use Apple Mail for the Gmail mailbox and your usual calendar app for events on the same Google account.

## Set up Google access

1. In a Google Cloud project, enable the **Gmail API** and **Google Calendar API**. If the app is just for your own Google account, choose **Personal mode** when setting up a new Google Auth Platform project. A managed Google Workspace account may also need administrator approval. [Google Auth Platform setup](https://support.google.com/cloud/answer/15544987?hl=en)
2. Create an OAuth client with application type **Desktop app** and download its JSON file. Keep the downloaded file somewhere private. [Google desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
3. On Mac, choose **Google Calendar** and **Gmail** in **Settings → Mail and calendar**. In **Mission Control**, choose **Connect Google Calendar** and **Connect Gmail**. Choose the same Desktop client JSON when each widget asks for it and complete Google consent in your browser.
4. Compare the widgets with the primary calendar and Gmail Inbox. To check read-state changes, mark a test message read or unread in Workbench and confirm it in Gmail or Apple Mail after Apple Mail syncs.

## Calendar and invitations

The calendar widget shows today's events from the account’s primary Google Calendar, including recurring and all-day events. The timeline marks the current time and opens Google Calendar and Google Meet links when available.

Calendar starts with read-only event access. To respond to an invitation on today’s timeline, choose **Enable invitation responses** and grant calendar write access for the same Google account. Review the account, organiser, meeting time and overlaps with busy events. Choose **Accept**, **Tentative**, or **Decline**, choose whether to request notifications, and submit. Workbench reads the event back before showing a recorded result. Use Google Calendar to respond to invitations for other days. [Google Calendar event updates](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch)

## Gmail

The inbox opens on **Unread**. Choose **Recent** to include read messages, and expand a message to see a short text preview. **Open in Gmail** opens the conversation in the browser. **Mark read** and **Mark unread** update Gmail's unread label and display the resulting state after the provider confirms it. [Gmail message updates](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/modify)

## Data and behaviour

- The calendar and inbox use separate Google consent and encrypted refresh credentials. The calendar requests `calendar.events.readonly` or `calendar.events` for invitation responses. Gmail requests `gmail.modify` for read-state changes. Identity scopes let Workbench show the connected account. [Calendar permissions](https://developers.google.com/workspace/calendar/api/auth) · [Gmail permissions](https://developers.google.com/workspace/gmail/api/auth/scopes)
- Main keeps credentials in OS-backed Safe Storage. Calendar entries and Gmail previews stay in memory. Widgets refresh independently while visible, and a failed refresh keeps the previous results and shows when they last synced.
- Gmail reads up to 15 recent and 15 unread inbox messages per refresh. Google Calendar uses the primary calendar and checks overlaps on that calendar.
- Invitation responses check the connected account and event version. Workbench records the attempted response before sending it to guard against accidental repeats, and reports uncertainty when it cannot verify the result.
- **Disconnect Google Calendar** and **Disconnect Gmail** clear the corresponding local connection. Google account settings manage provider-side consent.

Automated tests simulate Google's endpoints. Live verification with the intended Gmail and Google Calendar account requires consent and a test message and invitation.
