use framework "Foundation"
use framework "AppKit"
use scripting additions

on row(keys, values)
	return current application's NSDictionary's dictionaryWithObjects:values forKeys:keys
end row

on encode(value)
	set dataBytes to current application's NSJSONSerialization's dataWithJSONObject:value options:0 |error|:(missing value)
	return (current application's NSString's alloc()'s initWithData:dataBytes encoding:(current application's NSUTF8StringEncoding)) as text
end encode

on clip(incoming, maxSize)
	if incoming is missing value then return ""
	set shortText to incoming as text
	if (length of shortText) > maxSize then return text 1 thru maxSize of shortText
	return shortText
end clip

on accountRow(accountRef)
	tell application id "com.apple.mail"
		set identity to id of accountRef
		set accountName to name of accountRef
		set addresses to email addresses of accountRef
	end tell
	set addressLabel to ""
	if addresses is not missing value and (count of addresses) > 0 then set addressLabel to item 1 of addresses
	return my row({"id", "title", "detail"}, {identity, my clip(accountName, 240), my clip(addressLabel, 240)})
end accountRow

on messageRow(messageRef, formatter)
	tell application id "com.apple.mail"
		set identity to (id of messageRef) as text
		set internetID to message id of messageRef
		if internetID is missing value or internetID is "" then return missing value
		set sentBy to sender of messageRef
		set heading to subject of messageRef
		set received to date received of messageRef
		set opened to read status of messageRef
		try
			set previewText to content of messageRef
		on error
			set previewText to ""
		end try
	end tell
	if received is missing value then return missing value
	set receivedISO to (formatter's stringFromDate:received) as text
	return my row({"id", "version", "title", "sender", "receivedAt", "preview", "isRead"}, {identity, internetID, my clip(heading, 240), my clip(sentBy, 240), receivedISO, my clip(previewText, 240), opened})
end messageRow

on run(args)
	set commandName to item 1 of args
	if commandName is not "discover" then
		set activeApps to current application's NSRunningApplication's runningApplicationsWithBundleIdentifier:"com.apple.mail"
		if (activeApps's |count|()) = 0 then return my encode(my row({"error"}, {"not-running"}))
	end if
	try
		tell application id "com.apple.mail"
			if commandName is "discover" then
				set enabledAccounts to accounts whose enabled is true
				set accountRows to {}
				repeat with accountRef in enabledAccounts
					set end of accountRows to my accountRow(contents of accountRef)
					if (count of accountRows) ≥ 200 then exit repeat
				end repeat
				return my encode(my row({"choices"}, {accountRows}))
			end if

			set chosenAccount to first account whose id is (item 2 of args) and enabled is true
			set inboxBox to first mailbox of chosenAccount whose name is "INBOX"
			if commandName is "read" then
				set recentCount to count of messages of inboxBox
				if recentCount > 15 then set recentCount to 15
				set recentRefs to {}
				if recentCount > 0 then set recentRefs to messages 1 thru recentCount of inboxBox
				set unreadRefs to (messages of inboxBox whose read status is false)
				if (count of unreadRefs) > 15 then set unreadRefs to items 1 thru 15 of unreadRefs
			else
				set targetId to (item 3 of args) as integer
				set selectedMessage to first message of inboxBox whose id is targetId
				if (message id of selectedMessage) is not (item 4 of args) then return my encode(my row({"error"}, {"changed"}))
				if commandName is "open" then
					open selectedMessage
					activate
					return my encode(my row({"opened"}, {true}))
				end if
				if commandName is not "set-read" then return my encode(my row({"error"}, {"invalid"}))
				set wanted to (item 5 of args) is "true"
				set read status of selectedMessage to wanted
				set observed to read status of selectedMessage
				return my encode(my row({"isRead"}, {observed}))
			end if
		end tell
		set formatter to current application's NSISO8601DateFormatter's alloc()'s init()
		set recentRows to {}
		repeat with messageRef in recentRefs
			set itemRow to my messageRow(contents of messageRef, formatter)
			if itemRow is not missing value then set end of recentRows to itemRow
		end repeat
		set unreadRows to {}
		repeat with messageRef in unreadRefs
			set itemRow to my messageRow(contents of messageRef, formatter)
			if itemRow is not missing value then set end of unreadRows to itemRow
		end repeat
		return my encode(my row({"source", "recent", "unread"}, {my accountRow(chosenAccount), recentRows, unreadRows}))
	on error number failure
		if failure is -1743 then return my encode(my row({"error"}, {"permission"}))
		if failure is -1728 or failure is -1719 then return my encode(my row({"error"}, {"source"}))
		return my encode(my row({"error"}, {"unavailable"}))
	end try
end run
