import SwiftUI
import WebKit

private struct OfficeWebView: UIViewRepresentable {
    let client: OfficeClient
    func makeUIView(context: Context) -> WKWebView { client.browser }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct CompanyRequestView: View {
    @StateObject private var client = OfficeClient()
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    @State private var locked = true
    @State private var manualLock = false
    @State private var started = false

    var body: some View {
        ZStack {
            VStack(spacing: 0) {
                HStack(spacing: 16) {
                    Button { client.browser.goBack() } label: { Image(systemName: "chevron.backward").frame(width: 40, height: 44) }
                        .accessibilityLabel("رجوع").disabled(!client.hasHistory)
                    Menu {
                        ForEach(OfficeRoute.allCases) { route in Button(route.name) { client.open(route) } }
                        Button("تحديث") { client.browser.reload() }
                        Button("قفل الشاشة") { manualLock = true; locked = true }
                    } label: { Label("Orvanta", systemImage: "square.grid.2x2").font(.headline) }
                    Spacer()
                    Button("ملخص الفريق") { client.showSummary = true }.disabled(client.loading || client.failed)
                }.padding(.horizontal, 12)
                if client.loading { ProgressView().progressViewStyle(.linear) }
                if client.failed {
                    Spacer()
                    ContentUnavailableView("تعذّر فتح المكتب", systemImage: "wifi.exclamationmark", description: Text("تحقق من الاتصال ثم أعد المحاولة."))
                    Button("إعادة المحاولة") { client.retry() }.buttonStyle(.borderedProminent)
                    Spacer()
                } else {
                    OfficeWebView(client: client)
                }
            }
            .disabled(locked).accessibilityHidden(locked)
            if locked || phase != .active {
                Color(uiColor: .systemBackground).ignoresSafeArea()
                if locked { UnlockOffice(locked: $locked, automatic: !manualLock) }
            }
        }
        .onChange(of: phase) { _, value in
            if value == .background { client.showSummary = false; locked = true }
        }
        .onChange(of: locked) { _, value in
            if !value { manualLock = false }
            if !value && !started { started = true; client.open(.plan) }
        }
        .sheet(isPresented: $client.showSummary) {
            if phase == .active && !locked { TeamSummary(client: client) }
        }
        .alert("فتح رابط خارج الشركة؟", isPresented: Binding(get: { client.externalLink != nil }, set: { if !$0 { client.externalLink = nil } }), presenting: client.externalLink) { url in
            Button("فتح") { openURL(url) }
            Button("إلغاء", role: .cancel) {}
        } message: { url in Text(url.host ?? url.scheme ?? "") }
    }
}

private struct TeamSummary: View {
    @ObservedObject var client: OfficeClient
    @State private var snapshot: OfficeSnapshot?
    @State private var message: String?
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if let message {
                    Text(message)
                    Button("تحديث الملخص") { Task { await refresh() } }
                } else if let snapshot {
                    Section("سجل المكتب") {
                        LabeledContent("بانتظار قرارك", value: String(snapshot.counters.awaitingChairman))
                        LabeledContent("قيد التنفيذ", value: String(snapshot.counters.inProgress))
                        LabeledContent("تنبيهات", value: String(snapshot.counters.alerts))
                        LabeledContent("أُنجز اليوم", value: String(snapshot.counters.completedToday))
                        if !snapshot.tasksAvailable || snapshot.tasksTruncated == true {
                            Text("سجل المهام غير مكتمل").foregroundStyle(.orange)
                        }
                    }
                    Section("الموظفون") {
                        ForEach(snapshot.employees.filter { $0.id != "owner" && (query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) || $0.title.localizedCaseInsensitiveContains(query)) }) { person in
                            Button {
                                dismiss()
                                client.open(.plan, employee: person.id)
                            } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(person.name + " · " + person.title).font(.headline)
                                    Text(person.current?.title ?? "لا توجد مهمة ظاهرة").font(.subheadline).foregroundStyle(.secondary)
                                }.padding(.vertical, 4)
                            }
                        }
                    }
                } else { ProgressView("تحديث بيانات الشركة") }
            }
            .searchable(text: $query, prompt: "اسم الموظف أو دوره")
            .navigationTitle("ملخص الفريق")
            .toolbar { Button("إغلاق") { dismiss() } }
            .refreshable { await refresh() }
            .task { await refresh() }
        }
    }

    private func refresh() async {
        do {
            let fresh = try await client.summary()
            try Task.checkCancellation()
            snapshot = fresh
            message = nil
        } catch {
            snapshot = nil
            message = "تعذّر عرض السجل. تأكد من دخولك إلى الشركة ومن الاتصال بالإنترنت."
        }
    }
}
