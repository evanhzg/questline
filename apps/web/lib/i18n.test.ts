import { describe, expect, it } from "vitest";
import { MESSAGES, SITE_LANGS, langFrom, placeholders, t } from "./i18n";

describe("site words", () => {
  it("has every English message in French, with the same placeholders", () => {
    const en = MESSAGES.en;
    for (const lang of SITE_LANGS) {
      const m = MESSAGES[lang];
      expect(Object.keys(m).sort()).toEqual(Object.keys(en).sort());
      for (const key of Object.keys(en) as (keyof typeof en)[]) {
        expect(m[key].trim(), `${lang} ${key}`).not.toBe("");
        expect(placeholders(m[key]), `${lang} ${key}`).toEqual(placeholders(en[key]));
      }
    }
  });

  it("picks the browser's first language the site has", () => {
    expect(langFrom("fr-FR,fr;q=0.9,en;q=0.8")).toBe("fr");
    expect(langFrom("de-DE,de;q=0.9,fr;q=0.5,en;q=0.4")).toBe("fr");
    expect(langFrom("en-GB,fr;q=0.9")).toBe("en");
    expect(langFrom("fr;q=0.2,en;q=0.9")).toBe("en");
    expect(langFrom("de")).toBe("en");
    expect(langFrom("")).toBe("en");
    expect(langFrom(null)).toBe("en");
  });

  it("fills placeholders", () => {
    expect(t("en", "mc.linked", { date: "10/12/2026" })).toBe("Linked on 10/12/2026.");
    expect(t("fr", "mc.linked", { date: "10/12/2026" })).toBe("Relié le 10/12/2026.");
  });
});
