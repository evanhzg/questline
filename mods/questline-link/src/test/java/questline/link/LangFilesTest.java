package questline.link;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Every player-visible text is in English and French, with the same keys and the same arguments. */
class LangFilesTest {
    private static final String DIR = "assets/questline_link/lang/";
    private static final Pattern ARG = Pattern.compile("%(?:(\\d+)\\$)?([A-Za-z%])");

    private static Map<String, String> load(String locale) throws IOException {
        try (InputStream in = LangFilesTest.class.getClassLoader().getResourceAsStream(DIR + locale + ".json")) {
            assertNotNull(in, locale + ".json is missing");
            return Lang.read(in);
        }
    }

    /** The arguments of a text, %% left out: how many, and of which kind. */
    private static List<String> args(String text) {
        List<String> out = new ArrayList<>();
        Matcher m = ARG.matcher(text);
        while (m.find()) if (!"%".equals(m.group(2))) out.add(m.group(2));
        return out;
    }

    @Test
    void englishAndFrenchHaveTheSameKeys() throws IOException {
        assertEquals(new TreeSet<>(load(Lang.EN).keySet()), new TreeSet<>(load(Lang.FR).keySet()));
    }

    @Test
    void everyTextHasTheSameArgumentsInBothLanguages() throws IOException {
        Map<String, String> en = load(Lang.EN);
        Map<String, String> fr = load(Lang.FR);
        for (String key : en.keySet()) {
            assertFalse(en.get(key).isBlank(), "empty English text: " + key);
            assertFalse(fr.get(key).isBlank(), "empty French text: " + key);
            assertEquals(args(en.get(key)), args(fr.get(key)), "arguments differ: " + key);
        }
    }

    @Test
    void everyKeyTheCodeUsesExists() throws IOException {
        Set<String> used = new TreeSet<>();
        Pattern say = Pattern.compile("(?:say|tell)\\([a-z]+, \"([a-z_.]+)\"[,)]");
        Pattern cmd = Pattern.compile("\\bcmd\\(\"([a-z_.]+)\"\\)");
        Pattern hud = Pattern.compile("\\bhud\\(\"([a-z_.]+)\"\\)");
        Path src = Path.of("src/main/java");
        try (Stream<Path> files = Files.walk(src)) {
            for (Path f : files.filter(p -> p.toString().endsWith(".java")).toList()) {
                String code = Files.readString(f, StandardCharsets.UTF_8);
                for (Matcher m = say.matcher(code); m.find(); ) used.add("commands.questline_link." + m.group(1));
                for (Matcher m = cmd.matcher(code); m.find(); ) used.add("commands.questline_link." + m.group(1));
                for (Matcher m = hud.matcher(code); m.find(); ) used.add("hud.questline_link." + m.group(1));
            }
        }
        // Built from parts in the code: /ql help's lines, done and skip, the HUD switch.
        for (String h : List.of("link", "next", "done", "skip", "ask", "where", "sync", "share", "export"))
            used.add("commands.questline_link.help." + h);
        for (String k : Situation.KINDS) used.add("commands.questline_link.share.kind." + k);
        for (String how : List.of("done", "skip"))
            for (String end : List.of("ok", "none")) used.add("commands.questline_link." + how + "." + end);
        used.add("hud.questline_link.on");
        used.add("hud.questline_link.off");
        used.add("key.questline_link.toggle_hud");
        used.add("key.categories.questline_link");

        Set<String> missing = new TreeSet<>(used);
        missing.removeAll(load(Lang.EN).keySet());
        assertTrue(missing.isEmpty(), "keys used but not in en_us.json: " + missing);
        assertTrue(used.size() > 30, "the scan found too few keys: " + used.size());
    }

    @Test
    void picksFrenchForEveryFrenchClientAndEnglishOtherwise() {
        assertEquals(Lang.FR, Lang.localeFor("fr_fr"));
        assertEquals(Lang.FR, Lang.localeFor("fr_CA"));
        assertEquals(Lang.EN, Lang.localeFor("en_us"));
        assertEquals(Lang.EN, Lang.localeFor("de_de"));
        assertEquals(Lang.EN, Lang.localeFor(null));
        assertEquals("fr", Lang.questlineLang("fr_ca"));
        assertEquals("en", Lang.questlineLang("es_es"));
    }

    @Test
    void serverTextFallsBackToEnglishThenTheKey() {
        Lang lang = new Lang(Map.of(
                Lang.EN, Map.of("a", "Hello", "b", "Only English"),
                Lang.FR, Map.of("a", "Bonjour")));
        assertEquals("Bonjour", lang.text("fr_fr", "a"));
        assertEquals("Hello", lang.text("en_gb", "a"));
        assertEquals("Only English", lang.text("fr_fr", "b"));
        assertEquals("c", lang.text("fr_fr", "c"));
    }

    @Test
    void theShippedFilesLoad() {
        Lang lang = Lang.load(LangFilesTest.class.getClassLoader());
        assertTrue(lang.text("fr_fr", "commands.questline_link.link.ok").startsWith("Relié"));
        assertTrue(lang.text("en_us", "commands.questline_link.link.ok").startsWith("Linked"));
    }
}
