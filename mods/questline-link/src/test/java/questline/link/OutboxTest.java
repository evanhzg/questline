package questline.link;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class OutboxTest {
    private static final UUID A = UUID.fromString("0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0");
    private static final UUID B = UUID.fromString("11111111-2222-4333-8444-555555555555");

    @Test
    void groupsQuestsByTeamOnceEachWithTheirPlayers() {
        Outbox box = new Outbox();
        box.addQuests("team-1", List.of("270befade842144b"), List.of(A));
        box.addQuests("team-1", List.of("270BEFADE842144B", "012A8C905608C86E"), List.of(B));
        box.addQuests("team-2", List.of("4E943465A0F727A9"), List.of(B));
        List<Outbox.QuestBatch> out = box.drainQuests();
        assertEquals(List.of(
                new Outbox.QuestBatch("team-1", List.of("270BEFADE842144B", "012A8C905608C86E"), List.of(A, B)),
                new Outbox.QuestBatch("team-2", List.of("4E943465A0F727A9"), List.of(B))), out);
        assertTrue(box.isEmpty());
        assertEquals(List.of(), box.drainQuests());
    }

    @Test
    void putsBackWhatCouldNotBeSent() {
        Outbox box = new Outbox();
        box.addQuests("t", List.of("270BEFADE842144B"), List.of(A));
        Outbox.QuestBatch b = box.drainQuests().get(0);
        box.addQuests("t", List.of("012A8C905608C86E"), List.of(A));
        box.retry(b);
        assertEquals(List.of("012A8C905608C86E", "270BEFADE842144B"), box.drainQuests().get(0).done());
    }

    @Test
    void sendsAdvancementsOnceInPostsOfTwoHundred() {
        Outbox box = new Outbox();
        Outbox.Advancement first = new Outbox.Advancement(A, "minecraft:story/root", "2026-12-10T10:00:00Z");
        box.addAdvancement(first);
        box.addAdvancement(first);
        for (int i = 0; i < 250; i++)
            box.addAdvancement(new Outbox.Advancement(B, "mod:a" + i, "2026-12-10T10:00:00Z"));
        List<Outbox.Advancement> one = box.drainAdvancements();
        assertEquals(Outbox.ADVANCEMENTS_PER_POST, one.size());
        assertEquals(first, one.get(0));
        assertEquals(51, box.drainAdvancements().size());
        box.retry(one);
        assertEquals(first, box.drainAdvancements().get(0));
    }

    @Test
    void staysBoundedWhenQuestlineIsAwayForLong() {
        Outbox box = new Outbox();
        for (int i = 0; i < Outbox.MAX_ADVANCEMENTS + 50; i++)
            box.addAdvancement(new Outbox.Advancement(A, "mod:a" + i, "t"));
        int total = 0;
        for (List<Outbox.Advancement> l = box.drainAdvancements(); !l.isEmpty(); l = box.drainAdvancements())
            total += l.size();
        assertEquals(Outbox.MAX_ADVANCEMENTS, total);
    }
}
