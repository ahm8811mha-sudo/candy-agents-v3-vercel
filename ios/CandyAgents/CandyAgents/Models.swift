import Foundation

/// A strictly read-only projection of the authenticated office feed.
struct OfficeSnapshot: Decodable {
    struct Counts: Decodable {
        let awaitingChairman, completedToday, alerts, inProgress: Int
    }
    struct Person: Decodable, Identifiable {
        struct Work: Decodable { let title, status: String }
        let id, name, title, status: String
        let current: Work?
    }
    let asOf: String
    let employees: [Person]
    let counters: Counts
    let tasksAvailable: Bool
    let tasksTruncated: Bool?
}

enum OfficeRoute: String, CaseIterable, Identifiable {
    case plan = "/office?view=plan"
    case team = "/office?view=team"
    case board = "/office?view=board"
    case commands = "/commands"
    case decisions = "/decisions"
    case meetings = "/meetings"
    var id: String { rawValue }
    var name: String {
        switch self {
        case .plan: return "مخطط الشركة"
        case .team: return "متابعة الفريق"
        case .board: return "لوحة الرئيس"
        case .commands: return "الأوامر"
        case .decisions: return "القرارات"
        case .meetings: return "الاجتماعات"
        }
    }
}
