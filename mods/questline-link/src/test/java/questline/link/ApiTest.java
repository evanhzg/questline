package questline.link;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The bodies match what Questline's routes take (apps/web/lib/minecraft.ts, mclink.ts, mcquest.ts). */
class ApiTest {
    private static final UUID A = UUID.fromString("0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0");

    @Test
    void buildsTheBodiesTheRoutesTake() {
        assertEquals("{\"team\":\"t\",\"done\":[\"270BEFADE842144B\"],\"players\":[\"" + A + "\"]}",
                Api.progressBody("t", List.of("270BEFADE842144B"), List.of(A)).toString());
        assertEquals("{\"code\":\"ABCD2345\",\"player\":{\"uuid\":\"" + A + "\",\"name\":\"Alex\"}}",
                Api.linkBody(" abcd2345 ", A, "Alex").toString());
        assertEquals("{\"command\":\"next\",\"player\":\"" + A + "\"}",
                Api.commandBody("next", A, "270BEFADE842144B").toString());
        assertEquals("{\"command\":\"next\",\"player\":\"" + A + "\",\"lang\":\"fr\"}",
                Api.commandBody("next", A, null, "fr").toString());
        assertEquals("{\"command\":\"done\",\"player\":\"" + A + "\",\"quest\":\"270BEFADE842144B\"}",
                Api.commandBody("done", A, "270BEFADE842144B").toString());
        assertEquals("{\"command\":\"done\",\"player\":\"" + A + "\",\"quest\":\"270BEFADE842144B\",\"lang\":\"fr\"}",
                Api.commandBody("done", A, "270BEFADE842144B", "fr").toString());
        assertEquals("{\"command\":\"skip\",\"player\":\"" + A + "\"}", Api.commandBody("skip", A, null).toString());
        assertEquals("{\"command\":\"where\",\"player\":\"" + A + "\",\"item\":\"minecraft:diamond\"}",
                Api.whereBody(A, "minecraft:diamond").toString());
        assertEquals("{\"command\":\"where\",\"player\":\"" + A + "\",\"lang\":\"fr\",\"item\":\"minecraft:diamond\"}",
                Api.whereBody(A, "minecraft:diamond", "fr").toString());
        JsonObject ask = Api.askBody(A, "x".repeat(600), "fr");
        assertEquals(500, ask.get("question").getAsString().length());
        assertEquals("fr", ask.get("lang").getAsString());
        assertEquals("{\"events\":[{\"player\":\"" + A + "\",\"type\":\"advancement\",\"id\":\"minecraft:story/root\",\"at\":\"2026-12-10T10:00:00Z\"}]}",
                Api.eventsBody(List.of(new Outbox.Advancement(A, "minecraft:story/root", "2026-12-10T10:00:00Z"))).toString());
        assertEquals("/api/minecraft/ask?run=abc&player=" + A, Api.askPath("abc", A));
    }

    @Test
    void joinsTheAddressWithOrWithoutASlash() {
        assertEquals("https://q.example/api/x", Api.join("https://q.example/", "/api/x"));
        assertEquals("https://q.example/api/x", Api.join(" https://q.example ", "/api/x"));
    }

    @Test
    void readsTheAnswers() {
        JsonObject next = Api.parse("""
                {"step":{"quest":"012A8C905608C86E","title":"Find Poke Center","chapter":{"id":"C","title":"Getting Started"},
                 "tasks":["Find Poke Center"],"tip":"Follow the path north."},"changed":{"quest":"270BEFADE842144B","title":"Welcome","chapter":{"id":"C","title":"Getting Started"},"tasks":[]},
                 "book":{"done":2,"required":11}}""");
        Api.NextAnswer a = Api.nextAnswer(next);
        assertEquals(new Api.Step("012A8C905608C86E", "Find Poke Center", "Getting Started", List.of("Find Poke Center"), "Follow the path north."), a.step());
        assertEquals("Welcome", a.changed().title());
        assertEquals("", a.changed().tip());
        assertEquals(2, a.done());
        assertEquals(11, a.required());

        Api.NextAnswer none = Api.nextAnswer(Api.parse("{\"step\":null,\"book\":{\"done\":11,\"required\":11}}"));
        assertNull(none.step());
        assertNull(none.changed());

        List<Api.WhereHit> hits = Api.whereHits(Api.parse("""
                {"item":"minecraft:glowstone","quests":[{"quest":"3677156DC4D715D0","title":"10× Glowstone","chapter":"The Aether","as":"task","done":false},
                 {"quest":"6214530BEC461C9D","title":"First Catch","chapter":"Getting Started","as":"reward","done":true}]}"""));
        assertEquals(List.of(new Api.WhereHit("10× Glowstone", "The Aether", true, false),
                new Api.WhereHit("First Catch", "Getting Started", false, true)), hits);

        assertEquals(new Api.AskAnswer(Api.AskState.DONE, "Use glowstone."),
                Api.askAnswer(Api.parse("{\"state\":\"done\",\"answer\":\"Use glowstone.\"}")));
        assertEquals(Api.AskState.WAITING, Api.askAnswer(Api.parse("{\"state\":\"waiting\"}")).state());
        assertEquals(Api.AskState.FAILED, Api.askAnswer(Api.parse("{\"state\":\"failed\"}")).state());
    }

    @Test
    void survivesAnswersThatAreNotJson() {
        assertEquals(new JsonObject(), Api.parse("<html>Bad gateway</html>"));
        assertEquals(new JsonObject(), Api.parse(null));
        assertTrue(new Api.Reply(0, new JsonObject()).unreachable());
        assertTrue(new Api.Reply(502, new JsonObject()).unreachable());
        assertFalse(new Api.Reply(403, new JsonObject()).unreachable());
        assertTrue(new Api.Reply(201, new JsonObject()).ok());
    }

    @Test
    void asksForAndReadsGhostsFromTheWebsite() {
        java.util.UUID a = java.util.UUID.randomUUID();
        assertEquals("{\"players\":[\"" + a + "\"]}", Api.ghostsBody(java.util.List.of(a)).toString());
        JsonObject reply = Api.parse("{\"ghosts\":[{\"player\":\"" + a + "\",\"build\":\"smelter\"},"
                + "{\"player\":\"\",\"build\":\"x\"},\"junk\"]}");
        java.util.List<String[]> got = Api.ghostDeliveries(reply);
        assertEquals(1, got.size());
        assertEquals("smelter", got.get(0)[1]);
        assertTrue(Api.ghostDeliveries(null).isEmpty());
    }

    @Test
    void staysQuietWithoutAnAddressOrToken() {
        assertFalse(new Api(() -> "", () -> "qld_x").configured());
        assertFalse(new Api(() -> "https://q.example", () -> " ").configured());
        assertTrue(new Api(() -> "https://q.example", () -> "qld_x").configured());
    }
}
