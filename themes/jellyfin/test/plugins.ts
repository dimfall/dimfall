// Popular plugins' screens, for testing the theme's plugin styles (src/plugins.css) in a real
// Jellyfin without installing the plugins (engineering §15). Installing them in the test server
// would need their plugin repositories (the server runs without internet), and they target
// particular Jellyfin versions. Instead the test puts in the markup each plugin's script builds
// (its ids, classes and nesting, and the inline styles it sets) as of the version pinned below,
// written here by hand, and loads the plugin's own stylesheet from jsDelivr at that version,
// before the theme, as on a server. Nothing of the plugins is copied into this repository.
import type { Page } from "@playwright/test";

/** The plugins' own stylesheets, pinned to the commit the markup below follows. */
export const PLUGIN_CSS = {
  // github.com/IAmParadox27/jellyfin-plugin-media-bar (Media Bar 6.x, its default layout)
  mediaBar:
    "https://cdn.jsdelivr.net/gh/IAmParadox27/jellyfin-plugin-media-bar@c6269245b7bdcbb7fb3e1cc8b4a806eff8971098/slideshowpure.css",
  // github.com/IAmParadox27/jellyfin-plugin-home-sections
  homeSections:
    "https://cdn.jsdelivr.net/gh/IAmParadox27/jellyfin-plugin-home-sections@6911dac616bd65231134f37484320dd8f3f7751b/src/Jellyfin.Plugin.HomeScreenSections/Inject/HomeScreenSections.css",
};

/**
 * Loads a plugin stylesheet where a server has it: after Jellyfin's own (the plugins add theirs
 * to the page Jellyfin serves) and before the server's custom CSS, which Jellyfin adds last.
 * False when it cannot be fetched.
 */
export async function pluginStylesheet(page: Page, url: string) {
  return page.evaluate(
    (href) =>
      new Promise<boolean>((resolve) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        link.dataset.dfPlugin = "";
        link.onload = () => resolve(true);
        link.onerror = () => resolve(false);
        const custom = Array.from(document.querySelectorAll("style, link[rel='stylesheet']")).find(
          (el) => {
            try {
              const rules = (el as HTMLStyleElement).sheet?.cssRules ?? [];
              return Array.from(rules).some(
                (r) => r instanceof CSSImportRule && r.href.includes("dimfall"),
              );
            } catch {
              return false;
            }
          },
        );
        (custom?.parentNode ?? document.head).insertBefore(link, custom ?? null);
      }),
    url,
  );
}

/** Takes every plugin stylesheet and element out of the page again. */
export async function removePlugins(page: Page) {
  await page.evaluate(() => {
    for (const el of Array.from(document.querySelectorAll("[data-df-plugin]"))) el.remove();
    document.documentElement.style.removeProperty("--slideshow-page-offset");
  });
}

export type Title = {
  id: string;
  name: string;
  overview: string;
  year: number;
  rating: string;
  genres: string[];
};

/** Media Bar: the spotlight over home, one slide shown, as its script builds it. */
export function mediaBar(server: string, t: Title, count: number) {
  const image = (type: string) => `${server}/Items/${t.id}/Images/${type}?quality=90`;
  const dot = '<i class="material-icons fiber_manual_record separator-icon"></i>';
  const dots = Array.from(
    { length: count },
    (_, i) => `<span class="dot${i === 0 ? " active" : ""}" data-index="${i}"></span>`,
  ).join("");
  return `<div id="slides-container" data-df-plugin>
  <div class="slide active" data-item-id="${t.id}">
    <div class="backdrop-container">
      <img class="backdrop high-quality" src="${image("Backdrop/0")}" alt="" aria-hidden="true" loading="eager">
      <div class="backdrop-overlay"></div>
    </div>
    <div class="gradient-overlay"></div>
    <div class="featured-content">${t.name}</div>
    <div class="slide-content">
      <div class="logo-container"><img class="logo high-quality" src="${image("Logo")}" alt="${t.name}" loading="eager"></div>
      <div class="info-container"><div class="misc-info">
        <div class="star-rating-container"><span class="material-icons community-rating-star star" aria-hidden="true"></span>${t.rating}</div>
        ${dot}<div class="date">${t.year}</div>
        ${dot}<div class="age-rating mediaInfoOfficialRating" aria-label="Content rated PG-13" title="Rating: PG-13">PG-13</div>
        ${dot}<div class="runTime">Ends at 10:42 PM</div>
      </div></div>
      <div class="genre">${t.genres.map((g) => `<span>${g}</span>`).join(dot)}</div>
      <div class="plot-container"><div class="plot">${t.overview}</div></div>
      <div class="button-container">
        <button class="detailButton detail-button" tabindex="0"><span class="action-label">Details</span></button>
        <button class="detailButton btnPlay play-button" tabindex="0"><span class="play-text">Play</span></button>
        <button class="favorite-button favorited" tabindex="0"><span class="action-label">Favorite</span></button>
      </div>
    </div>
  </div>
  <div class="dots-container">${dots}</div>
  <div class="arrow left-arrow" role="button" tabindex="0" aria-label="Previous"><i class="material-icons chevron_left"></i></div>
  <div class="arrow right-arrow" role="button" tabindex="0" aria-label="Next"><i class="material-icons chevron_right"></i></div>
  <div class="pause-button ss-chrome" tabindex="0" aria-label="Pause" title="Pause"><i class="material-icons">pause</i></div>
</div>`;
}

/**
 * Home Screen Sections: two of its rows, made from a row of Jellyfin's own cards (the plugin
 * renders its rows with Jellyfin's card markup): Top Ten with its numbers, and Discover with its
 * Movie badges and request buttons.
 */
export async function homeSections(page: Page) {
  await page.evaluate(() => {
    const source = Array.from(document.querySelectorAll(".homeSectionsContainer .verticalSection"))
      .filter((s) => s.querySelectorAll(".overflowPortraitCard").length >= 5)
      .at(0);
    if (!source) throw new Error("No row of posters to build the plugin's rows from");
    const make = (title: string, setUp: (section: Element) => void) => {
      const section = source.cloneNode(true) as Element;
      section.setAttribute("data-df-plugin", "");
      const heading = section.querySelector(".sectionTitle");
      if (heading) heading.textContent = title;
      // Copies of cards Jellyfin had not loaded yet: their pictures, as its lazy loader would.
      section.querySelectorAll<HTMLElement>("[data-src]").forEach((el) => {
        el.style.backgroundImage = `url("${el.dataset.src}")`;
        el.classList.remove("lazy", "lazy-hidden");
      });
      section.querySelectorAll(".lazy-hidden-children").forEach((el) => {
        el.classList.remove("lazy-hidden-children");
      });
      setUp(section);
      source.parentElement?.insertBefore(section, source);
    };
    make("Top Ten Movies", (section) => {
      section.querySelector(".itemsContainer")?.classList.add("top-ten");
      section.querySelectorAll(".card").forEach((card, i) => {
        card.setAttribute("data-number", String(i + 1));
      });
    });
    make("Discover", (section) => {
      section.querySelectorAll(".card").forEach((card) => {
        card.classList.add("discover-card");
        card.querySelector(".cardScalable")?.classList.add("discoverCard-movie");
        card
          .querySelector(".cardOverlayButton-br")
          ?.insertAdjacentHTML(
            "afterbegin",
            '<button is="discover-requestbutton" type="button" class="discover-requestbutton cardOverlayButton cardOverlayButton-hover itemAction paper-icon-button-light emby-button" title="Request"><span class="material-icons cardOverlayButtonIcon cardOverlayButtonIcon-hover add" aria-hidden="true"></span></button>',
          );
      });
    });
  });
}

/** Jellyfin Enhanced: its settings panel (opened with ?) and a toast, with the inline styles it sets. */
export function enhancedPanel() {
  const shortcut = (name: string, key: string) =>
    `<div class="je-shortcut" style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid rgba(255,255,255,0.08)"><span>${name}</span><kbd style="background:rgba(255,255,255,0.1);padding:2px 8px;border-radius:4px;border:1px solid rgba(255,255,255,0.2)">${key}</kbd></div>`;
  const tab = (name: string, active = false) =>
    `<button type="button" class="tab-button${active ? " active" : ""}">${name}</button>`;
  return `<div id="jellyfin-enhanced-panel" data-df-plugin role="dialog" aria-modal="true" aria-labelledby="jePanelTitle" tabindex="-1" style="position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:rgb(24,24,24);color:#fff;padding:0;border-radius:16px;z-index:999999;font-size:14px;backdrop-filter:blur(20px);width:min(1040px,94vw);height:min(640px,86vh);box-shadow:0 10px 30px rgba(0,0,0,0.7);border:1px solid rgba(255,255,255,0.1);overflow:clip;display:flex;font-family:inherit;flex-direction:column">
  <style>
    #jellyfin-enhanced-panel .je-panel-body { display: grid; grid-template-columns: 240px minmax(0, 1fr); flex: 1; min-height: 0; background: rgb(24, 24, 24); }
    #jellyfin-enhanced-panel .je-panel-nav { display: flex; flex-direction: column; gap: 10px; padding: 14px 12px; border-right: 1px solid rgba(255,255,255,0.08); background: rgba(0,0,0,0.18); }
    #jellyfin-enhanced-panel .je-panel-search { padding: 9px 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.12); background: rgba(0,0,0,0.25); color: #fff; font-family: inherit; }
    #jellyfin-enhanced-panel .tab-button { position: relative; display: flex; width: 100%; padding: 10px 12px; border: none; border-radius: 8px; background: transparent; color: rgba(255,255,255,0.65); font-family: inherit; font-size: 14px; font-weight: 600; text-align: left; }
    #jellyfin-enhanced-panel .tab-button.active { background: rgba(255,255,255,0.08); color: #fff; }
    #jellyfin-enhanced-panel .tab-button.active::before { content: ""; position: absolute; left: 0; top: 7px; bottom: 7px; width: 3px; border-radius: 3px; background: #00a4dc; }
    #jellyfin-enhanced-panel .je-panel-main { overflow-y: auto; padding: 4px 20px 20px; }
    #jellyfin-enhanced-panel .je-pane-title { margin: 14px 0 12px; font-size: 17px; font-weight: 700; color: #fff; }
  </style>
  <div class="panel-header" style="position:relative;padding:14px 20px;border-bottom:1px solid rgba(255,255,255,0.1);background:rgba(0,0,0,0.2);display:flex;align-items:baseline;gap:10px">
    <div id="jePanelTitle" style="font-size:20px;font-weight:700;background:#00A4DC;-webkit-background-clip:text;-webkit-text-fill-color:transparent">Jellyfin Enhanced</div>
    <div style="font-size:12px;color:rgba(255,255,255,0.7)">Version 11.3</div>
    <button id="closeSettingsPanel" type="button" aria-label="Close" style="position:absolute;top:50%;right:20px;transform:translateY(-50%);background:rgba(255,255,255,0.1);border:none;color:#fff;font-size:16px;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center">×</button>
  </div>
  <div class="je-panel-body">
    <nav class="je-panel-nav" aria-label="Settings">
      <input id="jePanelSearch" class="je-panel-search" type="search" placeholder="Search settings…" aria-label="Search settings">
      <div class="je-panel-nav-items">${tab("Shortcuts", true)}${tab("Playback")}${tab("Subtitles")}${tab("Media tags")}${tab("Elsewhere")}</div>
    </nav>
    <div class="je-panel-main"><div class="je-pane active">
      <h3 class="je-pane-title">Shortcuts</h3>
      ${shortcut("Open search", "/")}${shortcut("Go home", "Shift+H")}${shortcut("Skip intro", "S")}${shortcut("Show this panel", "?")}
      <label style="display:flex;gap:8px;align-items:center;padding:12px 0"><input type="checkbox" checked> Skip intros by themselves</label>
    </div></div>
  </div>
</div>
<div class="jellyfin-enhanced-toast" data-df-plugin role="status" style="position:fixed;bottom:20px;right:20px;background:linear-gradient(135deg, rgba(0,0,0,0.9), rgba(40,40,40,0.9));color:#fff;padding:10px 14px;border-radius:8px;z-index:99999;font-size:15px;text-shadow:-1px -1px 10px black;font-weight:500;box-shadow:0 4px 20px rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.1)">Subtitles: English</div>`;
}
