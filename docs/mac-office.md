# Use Apple Mail and Apple Calendar in Workbench

On your Mac, add or enable your account in **System Settings → Internet Accounts** and check that the inbox appears in Apple Mail and your calendar appears in Apple Calendar.

1. In **Workbench → Settings → Mail and calendar**, choose **Apple Mail** and **Apple Calendar** as the data sources.
2. In **Mission Control → Inbox**, click **Find Apple Mail accounts**, approve the macOS Automation prompt, then choose the account and select **Use this inbox**.
3. In **Mission Control → Calendar**, click **Find Apple calendars**, grant calendar access, then choose **Use this calendar**.

The inbox opens on unread messages from the selected account. Switch to **Recent** to include read messages. You can expand a preview, open the message in Mail, and mark it read or unread. Apple Mail handles sync back to your mail provider. Keep Mail open for workspace refreshes.

The timeline shows today's events on the selected calendar. It can open supported conference links. To accept or decline an invitation, use **Open Apple Calendar** and respond there.

These connections use macOS permissions and the accounts already synced to your Mac. Their account and calendar selection lives in the local app profile. You can change the selection or disconnect each one independently. **Settings → Mail and calendar** also offers the Google API sources.

The Apple Calendar helper requires macOS 14 or later. Use the packaged Workbench app for stable macOS permission prompts. To build it on a Mac, install the Xcode Command Line Tools and run `npm run package:apps`. [Apple Calendar permission](https://developer.apple.com/documentation/eventkit/accessing-the-event-store) · [Apple Mail Automation permission](https://support.apple.com/guide/mac-help/allow-apps-to-automate-and-control-other-apps-mchl108e1718/mac)
