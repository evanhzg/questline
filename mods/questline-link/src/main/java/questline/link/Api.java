package questline.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;

/**
 * Questline's HTTP API, as the server copy of the mod uses it: the endpoints of the save watcher (5.2)
 * and of Questline Link (5.3, 5.9), all with the server's MINECRAFT_SERVER token. The request bodies and the
 * answers are built and read here, without Minecraft classes, so they are unit-tested.
 */
public final class Api {
    /** An answer: its HTTP status (0 when Questline could not be reached) and its JSON. */
    public record Reply(int status, JsonObject body) {
        public boolean ok() {
            return status >= 200 && status < 300;
        }

        public boolean unreachable() {
            return status == 0 || status >= 500;
        }
    }

    /** The quest Questline shows a player as next, with an optional short walkthrough tip (5.13). */
    public record Step(String quest, String title, String chapter, List<String> tasks, String tip) {}

    /** What {@code next}, {@code done} and {@code skip} answer. */
    public record NextAnswer(Step step, Step changed, int done, int required) {}

    public record WhereHit(String title, String chapter, boolean asTask, boolean done) {}

    public enum AskState { WAITING, DONE, FAILED }

    public record AskAnswer(AskState state, String answer) {}

    private final Supplier<String> baseUrl;
    private final Supplier<String> token;
    private final HttpClient http;

    public Api(Supplier<String> baseUrl, Supplier<String> token) {
        this.baseUrl = baseUrl;
        this.token = token;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    }

    /** Both the address and the token are set in the config. */
    public boolean configured() {
        return !baseUrl.get().isBlank() && !token.get().isBlank();
    }

    static String join(String base, String path) {
        String b = base.trim();
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        return b + path;
    }

    public CompletableFuture<Reply> post(String path, JsonObject body) {
        return send(HttpRequest.newBuilder(URI.create(join(baseUrl.get(), path)))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body.toString(), StandardCharsets.UTF_8)));
    }

    /** The same, sent gzip: a situation or a recipe export part can be larger than a proxy allows plain. */
    public CompletableFuture<Reply> postGzip(String path, JsonObject body) {
        return send(HttpRequest.newBuilder(URI.create(join(baseUrl.get(), path)))
                .header("Content-Type", "application/json")
                .header("Content-Encoding", "gzip")
                .POST(HttpRequest.BodyPublishers.ofByteArray(RecipeExport.gzip(body.toString()))));
    }

    public CompletableFuture<Reply> get(String path) {
        return send(HttpRequest.newBuilder(URI.create(join(baseUrl.get(), path))).GET());
    }

    private CompletableFuture<Reply> send(HttpRequest.Builder req) {
        HttpRequest r = req.header("Authorization", "Bearer " + token.get().trim())
                .header("Accept", "application/json")
                .timeout(Duration.ofSeconds(20))
                .build();
        return http.sendAsync(r, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
                .thenApply(res -> new Reply(res.statusCode(), parse(res.body())))
                .exceptionally(e -> new Reply(0, new JsonObject()));
    }

    static JsonObject parse(String s) {
        try {
            JsonElement e = JsonParser.parseString(s == null ? "" : s);
            return e.isJsonObject() ? e.getAsJsonObject() : new JsonObject();
        } catch (RuntimeException e) {
            return new JsonObject();
        }
    }

    // Bodies --------------------------------------------------------------------------------------

    public static JsonObject progressBody(String team, List<String> done, List<UUID> players) {
        JsonObject o = new JsonObject();
        o.addProperty("team", team);
        o.add("done", strings(done));
        JsonArray p = new JsonArray();
        for (UUID u : players) p.add(u.toString());
        o.add("players", p);
        return o;
    }

    public static JsonObject linkBody(String code, UUID player, String name) {
        JsonObject p = new JsonObject();
        p.addProperty("uuid", player.toString());
        p.addProperty("name", name);
        JsonObject o = new JsonObject();
        o.addProperty("code", code.trim().toUpperCase());
        o.add("player", p);
        return o;
    }

    /** {@code next}, {@code done} or {@code skip}; {@code quest} is the step the player saw, or null. */
    public static JsonObject commandBody(String command, UUID player, String quest) {
        return commandBody(command, player, quest, null);
    }

    /** The same, carrying the player's game language ("en" or "fr") when known (5.13). */
    public static JsonObject commandBody(String command, UUID player, String quest, String lang) {
        JsonObject o = new JsonObject();
        o.addProperty("command", command);
        o.addProperty("player", player.toString());
        if (quest != null && !"next".equals(command)) o.addProperty("quest", quest);
        if (lang != null && !lang.isEmpty()) o.addProperty("lang", lang);
        return o;
    }

    public static JsonObject whereBody(UUID player, String item) {
        return whereBody(player, item, null);
    }

    public static JsonObject whereBody(UUID player, String item, String lang) {
        JsonObject o = commandBody("where", player, null, lang);
        o.addProperty("item", item);
        return o;
    }

    public static JsonObject askBody(UUID player, String question, String lang) {
        JsonObject o = commandBody("ask", player, null);
        o.addProperty("question", question.length() > 500 ? question.substring(0, 500) : question);
        o.addProperty("lang", lang);
        return o;
    }

    /** The online players to ask for ghosts sent from the website (5.16). */
    public static JsonObject ghostsBody(List<UUID> players) {
        JsonObject o = new JsonObject();
        JsonArray a = new JsonArray();
        for (UUID p : players) a.add(p.toString());
        o.add("players", a);
        return o;
    }

    /** Questline's answer: each player's build key, in order. */
    public static List<String[]> ghostDeliveries(JsonObject o) {
        List<String[]> out = new ArrayList<>();
        if (o == null || !o.has("ghosts") || !o.get("ghosts").isJsonArray()) return out;
        for (com.google.gson.JsonElement e : o.getAsJsonArray("ghosts")) {
            if (!e.isJsonObject()) continue;
            String player = str(e.getAsJsonObject(), "player");
            String build = str(e.getAsJsonObject(), "build");
            if (!player.isEmpty() && !build.isEmpty()) out.add(new String[]{player, build});
        }
        return out;
    }

    public static JsonObject eventsBody(List<Outbox.Advancement> list) {
        JsonArray events = new JsonArray();
        for (Outbox.Advancement a : list) {
            JsonObject e = new JsonObject();
            e.addProperty("player", a.player().toString());
            e.addProperty("type", "advancement");
            e.addProperty("id", a.id());
            e.addProperty("at", a.at());
            events.add(e);
        }
        JsonObject o = new JsonObject();
        o.add("events", events);
        return o;
    }

    public static String askPath(String run, UUID player) {
        return "/api/minecraft/ask?run=" + URLEncoder.encode(run, StandardCharsets.UTF_8)
                + "&player=" + player;
    }

    // Answers -------------------------------------------------------------------------------------

    public static Step step(JsonObject o) {
        if (o == null || !o.has("quest")) return null;
        JsonObject ch = o.has("chapter") && o.get("chapter").isJsonObject()
                ? o.getAsJsonObject("chapter") : new JsonObject();
        List<String> tasks = new ArrayList<>();
        if (o.has("tasks") && o.get("tasks").isJsonArray())
            for (JsonElement t : o.getAsJsonArray("tasks")) tasks.add(t.getAsString());
        return new Step(str(o, "quest"), str(o, "title"), str(ch, "title"), tasks, str(o, "tip"));
    }

    public static NextAnswer nextAnswer(JsonObject o) {
        JsonObject book = o.has("book") && o.get("book").isJsonObject()
                ? o.getAsJsonObject("book") : new JsonObject();
        return new NextAnswer(
                obj(o, "step") == null ? null : step(obj(o, "step")),
                obj(o, "changed") == null ? null : step(obj(o, "changed")),
                num(book, "done"),
                num(book, "required"));
    }

    public static List<WhereHit> whereHits(JsonObject o) {
        List<WhereHit> hits = new ArrayList<>();
        if (!o.has("quests") || !o.get("quests").isJsonArray()) return hits;
        for (JsonElement e : o.getAsJsonArray("quests")) {
            JsonObject q = e.getAsJsonObject();
            hits.add(new WhereHit(str(q, "title"), str(q, "chapter"), "task".equals(str(q, "as")),
                    q.has("done") && q.get("done").getAsBoolean()));
        }
        return hits;
    }

    public static AskAnswer askAnswer(JsonObject o) {
        String state = str(o, "state");
        if ("done".equals(state)) return new AskAnswer(AskState.DONE, str(o, "answer"));
        if ("waiting".equals(state)) return new AskAnswer(AskState.WAITING, "");
        return new AskAnswer(AskState.FAILED, "");
    }

    private static JsonArray strings(List<String> list) {
        JsonArray a = new JsonArray();
        for (String s : list) a.add(s);
        return a;
    }

    private static JsonObject obj(JsonObject o, String k) {
        return o.has(k) && o.get(k).isJsonObject() ? o.getAsJsonObject(k) : null;
    }

    private static String str(JsonObject o, String k) {
        return o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsString() : "";
    }

    private static int num(JsonObject o, String k) {
        return o.has(k) && o.get(k).isJsonPrimitive() ? o.get(k).getAsInt() : 0;
    }
}
