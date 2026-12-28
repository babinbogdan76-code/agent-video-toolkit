"use client";

/** Остання лінія: помилка в самій оболонці. Без спільних компонентів, бо саме вони могли не завантажитися. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="uk">
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          fontFamily: "system-ui, sans-serif",
          background: "#f1f3f5",
          color: "#14171c",
        }}
      >
        <main style={{ padding: 24, maxWidth: 360, textAlign: "center" }}>
          <h1 style={{ fontSize: 20 }}>StockFlow тимчасово недоступний</h1>
          <p style={{ color: "#59606b" }}>
            Ваші дані збережено. Оновіть сторінку за хвилину.{error.digest ? ` Код помилки: ${error.digest}.` : ""}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              minHeight: 44,
              padding: "0 20px",
              border: 0,
              borderRadius: 12,
              background: "#14171c",
              color: "#fff",
              font: "inherit",
              fontWeight: 600,
            }}
          >
            Оновити сторінку
          </button>
        </main>
      </body>
    </html>
  );
}
