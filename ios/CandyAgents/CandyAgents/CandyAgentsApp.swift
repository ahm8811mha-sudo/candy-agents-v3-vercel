import SwiftUI
import LocalAuthentication

@main
struct OrvantaApp: App {
    var body: some Scene {
        WindowGroup {
            CompanyRequestView()
                .environment(\.layoutDirection, .rightToLeft)
        }
    }
}

struct UnlockOffice: View {
    @Binding var locked: Bool
    let automatic: Bool
    @Environment(\.scenePhase) private var phase
    @State private var waiting = false

    var body: some View {
        VStack(spacing: 24) {
            Image(systemName: "lock.shield").font(.system(size: 58)).foregroundStyle(.teal)
            Text("Orvanta").font(.largeTitle.bold())
            Button("فتح المكتب") { Task { await unlock() } }
                .buttonStyle(.borderedProminent).disabled(waiting)
        }
        .task { if automatic { await unlock() } }
    }

    private func unlock() async {
        guard !waiting else { return }
        waiting = true
        defer { waiting = false }
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // A device without a passcode still needs the company login.
            if error?.code == LAError.passcodeNotSet.rawValue { locked = false }
            return
        }
        do {
            let allowed = try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "فتح مكتب الشركة")
            if phase != .background && allowed { locked = false }
        } catch { /* Leave the lock visible after cancellation. */ }
    }
}
