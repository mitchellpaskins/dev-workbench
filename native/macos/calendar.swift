import EventKit
import Foundation

struct Choice: Encodable {
    let id: String
    let title: String
    let detail: String
}

struct Appointment: Encodable {
    let id: String
    let title: String
    let startsAt: Date
    let endsAt: Date
    let allDay: Bool
    let awaitingResponse: Bool
    let joinUrl: String?
}

struct Result: Encodable {
    var choices: [Choice]? = nil
    var source: Choice? = nil
    var events: [Appointment]? = nil
    var error: String? = nil
    var version: Int? = nil
}

func summary(_ calendar: EKCalendar) -> Choice {
    Choice(id: calendar.calendarIdentifier, title: String(calendar.title.prefix(240)),
           detail: String(calendar.source.title.prefix(240)))
}

@available(macOS 14.0, *)
func run(_ args: [String]) async -> Result {
    if args == ["probe"] { return Result(version: 1) }
    guard let command = args.first else { return Result(error: "invalid") }

    let store = EKEventStore()
    var status = EKEventStore.authorizationStatus(for: .event)
    if command == "discover", status == .notDetermined || status == .writeOnly {
        do {
            _ = try await store.requestFullAccessToEvents()
            status = EKEventStore.authorizationStatus(for: .event)
        } catch {
            return Result(error: "permission")
        }
    }
    guard status == .fullAccess else { return Result(error: "permission") }

    if command == "discover" {
        let calendars = store.calendars(for: .event).map(summary).sorted {
            $0.detail != $1.detail ? $0.detail < $1.detail : $0.title < $1.title
        }
        return Result(choices: Array(calendars.prefix(200)))
    }
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard command == "read", args.count == 4,
          let start = formatter.date(from: args[2]), let end = formatter.date(from: args[3]),
          start < end, end.timeIntervalSince(start) <= 86_400 * 9 else { return Result(error: "invalid") }
    guard let calendar = store.calendar(withIdentifier: args[1]) else { return Result(error: "source") }

    let predicate = store.predicateForEvents(withStart: start, end: end, calendars: [calendar])
    let events = store.events(matching: predicate).filter { $0.status != .canceled }.sorted { $0.startDate < $1.startDate }
    let appointments = events.prefix(300).compactMap { event -> Appointment? in
        guard let id = event.eventIdentifier, let start = event.startDate, let end = event.endDate, start <= end else { return nil }
        let waiting = event.attendees?.contains {
            $0.isCurrentUser && $0.participantStatus == .pending
        } ?? false
        let location = event.location?.trimmingCharacters(in: .whitespacesAndNewlines)
        let eventURL = event.url?.absoluteString
        let joinURL = [eventURL, location].compactMap { $0 }.first { value in
            guard let url = URLComponents(string: value), url.scheme == "https", let host = url.host?.lowercased() else { return false }
            return ["meet.google.com", "teams.microsoft.com", "zoom.us"].contains(host) || host.hasSuffix(".zoom.us")
        }
        return Appointment(id: id + ":" + String(start.timeIntervalSince1970),
                           title: String((event.title ?? "(No title)").prefix(240)), startsAt: start, endsAt: end,
                           allDay: event.isAllDay, awaitingResponse: waiting, joinUrl: joinURL.map { String($0.prefix(4096)) })
    }
    return Result(source: summary(calendar), events: appointments)
}

@main
enum WorkbenchCalendar {
    static func main() async {
        let result: Result
        if #available(macOS 14.0, *) {
            result = await run(Array(CommandLine.arguments.dropFirst()))
        } else {
            result = Result(error: "unsupported")
        }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        if let data = try? encoder.encode(result) {
            FileHandle.standardOutput.write(data)
        }
    }
}
