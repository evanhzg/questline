package questline.link;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The mod's own lang files, read on the server too. A player without the mod has no
 * {@code questline_link} keys in their client, so every message is sent as a translatable component
 * with a fallback: the server's text in the player's language (their client setting), French or
 * English. A player with the mod reads the same key from their own copy of the files.
 *
 * <p>Pure Java: no Minecraft class is touched here, so it is unit-tested as is.
 */
public final class Lang {
    public static final String EN = "en_us";
    public static final String FR = "fr_fr";
    /** The languages the mod ships, English first: it is the fallback. */
    public static final List<String> LOCALES = List.of(EN, FR);

    private final Map<String, Map<String, String>> byLocale;

    public Lang(Map<String, Map<String, String>> byLocale) {
        this.byLocale = byLocale;
    }

    /** Reads {@code assets/questline_link/lang/<locale>.json} for each shipped locale. */
    public static Lang load(ClassLoader loader) {
        Map<String, Map<String, String>> all = new HashMap<>();
        for (String locale : LOCALES) {
            String path = "assets/" + QuestlineLinkIds.MOD_ID + "/lang/" + locale + ".json";
            try (InputStream in = loader.getResourceAsStream(path)) {
                all.put(locale, in == null ? Map.of() : read(in));
            } catch (IOException e) {
                all.put(locale, Map.of());
            }
        }
        return new Lang(all);
    }

    public static Map<String, String> read(InputStream in) throws IOException {
        try (InputStreamReader r = new InputStreamReader(in, StandardCharsets.UTF_8)) {
            JsonObject o = JsonParser.parseReader(r).getAsJsonObject();
            Map<String, String> m = new HashMap<>();
            for (var e : o.entrySet()) m.put(e.getKey(), e.getValue().getAsString());
            return m;
        }
    }

    /** The shipped locale for a client language setting ("fr_ca" reads French), English otherwise. */
    public static String localeFor(String clientLanguage) {
        String l = clientLanguage == null ? "" : clientLanguage.toLowerCase(Locale.ROOT);
        return l.startsWith("fr") ? FR : EN;
    }

    /** The language Questline answers in for a client language setting: "fr" or "en". */
    public static String questlineLang(String clientLanguage) {
        return FR.equals(localeFor(clientLanguage)) ? "fr" : "en";
    }

    /** The text of a key in the player's language, then English, then the key itself. */
    public String text(String clientLanguage, String key) {
        String t = byLocale.getOrDefault(localeFor(clientLanguage), Map.of()).get(key);
        if (t == null) t = byLocale.getOrDefault(EN, Map.of()).get(key);
        return t == null ? key : t;
    }

    public Map<String, String> keys(String locale) {
        return byLocale.getOrDefault(locale, Map.of());
    }
}
