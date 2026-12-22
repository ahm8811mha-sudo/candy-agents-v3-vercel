export default function StoreLoading() {
  return (
    <div
      dir="rtl"
      lang="ar"
      aria-live="polite"
      aria-busy="true"
      style={{
        minHeight: "100vh",
        background: "#FAF8F5",
        color: "#161513",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        fontFamily: '"Cairo", system-ui, sans-serif',
      }}
    >
      <div style={{ fontFamily: '"Reem Kufi", "Cairo", sans-serif', fontSize: 40, fontWeight: 700, lineHeight: 1 }}>
        موسم
      </div>
      <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.18em", color: "#B57B3A" }}>مختارات الموسم</div>
    </div>
  );
}
