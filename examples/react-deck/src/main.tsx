// Three 1920×1080 slides, scaled to fit the window, with planted defects for the e2e check.
import { chaAttrs, extractDeck, lintDom, type Archetype } from "cha-cha/browser";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

const W = 1920, H = 1080;
const at = (left: number, top: number, width: number, height?: number): CSSProperties =>
  ({ position: "absolute", left, top, width, height, margin: 0 });
const CHART = "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#e0e7ff"/>` +
  `<rect x="60" y="110" width="60" height="70" fill="#4f46e5"/><rect x="170" y="70" width="60" height="110" fill="#4f46e5"/>` +
  `<rect x="280" y="30" width="60" height="150" fill="#4f46e5"/></svg>`);

function Slide({ id, archetype, children }: { id: string; archetype: Archetype; children: ReactNode }) {
  return (
    <section
      {...chaAttrs({ slide: id, archetype })}
      style={{ position: "relative", width: W, height: H, overflow: "hidden", background: "#ffffff", color: "#111827", fontFamily: "Arial, sans-serif", textWrap: "pretty" }}
    >
      {children}
    </section>
  );
}

function Deck() {
  const fit = () => Math.min(window.innerWidth / W, window.innerHeight / H);
  const [scale, setScale] = useState(fit);
  useEffect(() => {
    const onResize = () => setScale(fit());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const slides = [
    // Defects: body text overflowing its fixed 120px height; grey-on-white body text.
    <Slide id="overflow" archetype="standard-content">
      <h1 {...chaAttrs({ role: "title" })} style={{ ...at(120, 96, 1680), fontSize: 72, lineHeight: 1.2, textWrap: "balance" }}>Quarterly results</h1>
      <p {...chaAttrs({ id: "overflow-box", role: "body" })} style={{ ...at(120, 260, 800, 120), fontSize: 40, lineHeight: 1.2 }}>
        Revenue grew twelve percent while operating costs stayed flat, so margins expanded in every region and the
        team expects the same trend to continue through next quarter.
      </p>
      <p {...chaAttrs({ id: "faint-body", role: "body" })} style={{ ...at(120, 760, 1200), fontSize: 32, color: "#c4c4c4" }}>
        Figures come from the internal finance dashboard and are unaudited.
      </p>
    </Slide>,
    // Defect: step 4 sits at left 124 while the title and steps 1 to 3 share left 120.
    <Slide id="alignment" archetype="process">
      <h1 {...chaAttrs({ role: "title" })} style={{ ...at(120, 96, 1680), fontSize: 72, lineHeight: 1.2, textWrap: "balance" }}>Four steps to launch</h1>
      {[[120, "Plan the release scope"], [120, "Build and test"], [120, "Stage the rollout"], [124, "Ship and measure"]].map(
        ([left, text], i) => (
          <p key={i} {...chaAttrs({ id: `step-${i + 1}`, role: "body" })} style={{ ...at(left as number, 260 + i * 180, 600, 100), fontSize: 40, lineHeight: 1.2 }}>
            {text}
          </p>
        ),
      )}
    </Slide>,
    // Clean. The tight 0.9 headline sits 8px above the subtitle: glyph boxes overhang, line boxes don't collide.
    <Slide id="clean" archetype="standard-content">
      <h1 {...chaAttrs({ role: "title" })} style={{ ...at(120, 96, 1680), fontSize: 80, lineHeight: 0.9, textWrap: "balance" }}>A clean slide</h1>
      <p {...chaAttrs({ role: "subtitle" })} style={{ ...at(120, 176, 1680), fontSize: 40, color: "#4b5563" }}>Nothing here should trip an error</p>
      <div {...chaAttrs({ id: "card" })} style={{ ...at(120, 340, 800, 400), boxSizing: "border-box", padding: 48, borderRadius: 24, background: "#f3f4f6" }}>
        <p {...chaAttrs({ role: "body" })} style={{ margin: 0, fontSize: 36, lineHeight: 1.3 }}>
          Cards hold their text with room to spare, and the text inside keeps strong contrast.
        </p>
      </div>
      <img {...chaAttrs({ id: "chart", role: "illustration" })} src={CHART} alt="" style={at(1040, 340, 640, 320)} />
    </Slide>,
  ];

  return (
    <main>
      {slides.map((slide, i) => (
        <div key={i} style={{ width: W * scale, height: H * scale, overflow: "hidden", marginBottom: 16 }}>
          <div style={{ width: W, transform: `scale(${scale})`, transformOrigin: "top left" }}>{slide}</div>
        </div>
      ))}
    </main>
  );
}

Object.assign(window, { chacha: { lintDom, extractDeck } });
createRoot(document.getElementById("root")!).render(<Deck />);
