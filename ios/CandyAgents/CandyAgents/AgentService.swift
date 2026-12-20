import Foundation
import WebKit
import UIKit

@MainActor
final class OfficeClient: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    static let origin = "https://candy-agents-v3-vercel.vercel.app"
    let browser = WKWebView(frame: .zero)
    @Published var loading = false
    @Published var failed = false
    @Published var hasHistory = false
    @Published var showSummary = false
    @Published var externalLink: URL?
    private var requested: URL?

    override init() {
        super.init()
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.allowsBackForwardNavigationGestures = true
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.customUserAgent = nil
    }

    func open(_ route: OfficeRoute, employee: String? = nil) {
        guard var parts = URLComponents(string: Self.origin + route.rawValue) else { return }
        if let employee {
            parts.queryItems = (parts.queryItems ?? []) + [URLQueryItem(name: "desk", value: employee)]
        }
        guard let url = parts.url else { return }
        load(url)
    }

    private func load(_ url: URL) {
        requested = url
        failed = false
        browser.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func retry() {
        if let url = requested ?? browser.url { load(url) } else { open(.plan) }
    }

    private func internalURL(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == URL(string: Self.origin)?.host && (url.port ?? 443) == 443
            && url.user == nil && url.password == nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if internalURL(url) {
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                if action.request.httpMethod == "GET" { load(url) }
                return
            }
            if action.targetFrame?.isMainFrame == true && action.request.httpMethod == "GET" { requested = url }
            decisionHandler(.allow)
            return
        }
        if action.navigationType == .linkActivated && ["https","tel","mailto"].contains(url.scheme ?? "") {
            externalLink = url
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        failed = false
        loading = true
        showSummary = false
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        hasHistory = webView.canGoBack
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { problem(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { problem(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed = true; loading = false }
    private func problem(_ error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { loading = false; failed = true }
    }

    // The server's authentication cookie stays inside WebKit. No tokens are copied or stored in Swift.
    func summary() async throws -> OfficeSnapshot {
        guard let url = browser.url, internalURL(url) else { throw URLError(.userAuthenticationRequired) }
        let script = """
            const response = await fetch('/api/company/office', { credentials:'same-origin', cache:'no-store' });
            if (!response.ok) return String(response.status);
            return await response.text();
            """
        let result = try await browser.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .defaultClient)
        guard let text = result as? String, text != "401", text != "403" else {
            throw URLError(.userAuthenticationRequired)
        }
        return try JSONDecoder().decode(OfficeSnapshot.self, from: Data(text.utf8))
    }

    // All confirmations belong to the user, including external delivery and spend.
    private func dialog(_ message: String, cancel: Bool, input: String? = nil, response: @escaping (String?) -> Void) {
        guard let root = browser.window?.rootViewController, root.presentedViewController == nil,
              UIApplication.shared.applicationState == .active else { response(nil); return }
        let alert = UIAlertController(title: "Orvanta", message: message, preferredStyle: .alert)
        if let input { alert.addTextField { $0.text = input } }
        if cancel { alert.addAction(UIAlertAction(title: "إلغاء", style: .cancel) { _ in response(nil) }) }
        alert.addAction(UIAlertAction(title: "موافق", style: .default) { [weak alert] _ in
            response(alert?.textFields?.first?.text ?? "")
        })
        root.present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        dialog(message, cancel: true) { completionHandler($0 != nil) }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        dialog(message, cancel: false) { _ in completionHandler() }
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        dialog(prompt, cancel: true, input: defaultText ?? "", response: completionHandler)
    }
}
