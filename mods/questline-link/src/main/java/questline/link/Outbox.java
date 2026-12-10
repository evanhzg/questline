package questline.link;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * What waits to be sent to Questline: completed quests per FTB team (with the team's players at the
 * time) and earned advancements. Collected on the server thread, sent in batches by a timer, put back
 * when Questline cannot be reached. Bounded, so a long outage cannot fill the server's memory; the
 * full sync on each login fills any gap. Pure Java, unit-tested.
 */
public final class Outbox {
    /** One POST of {@code /api/minecraft/progress}. */
    public record QuestBatch(String team, List<String> done, List<UUID> players) {}

    /** One advancement for {@code /api/minecraft/events}. */
    public record Advancement(UUID player, String id, String at) {}

    public static final int MAX_QUESTS_PER_TEAM = 20_000;
    public static final int MAX_ADVANCEMENTS = 2_000;
    public static final int ADVANCEMENTS_PER_POST = 200;

    private final Map<String, Set<String>> quests = new LinkedHashMap<>();
    private final Map<String, Set<UUID>> players = new LinkedHashMap<>();
    private final List<Advancement> advancements = new ArrayList<>();

    public synchronized void addQuests(String team, Iterable<String> done, Iterable<UUID> who) {
        Set<String> q = quests.computeIfAbsent(team, t -> new LinkedHashSet<>());
        for (String id : done) if (q.size() < MAX_QUESTS_PER_TEAM) q.add(id.toUpperCase());
        Set<UUID> p = players.computeIfAbsent(team, t -> new LinkedHashSet<>());
        for (UUID u : who) p.add(u);
    }

    public synchronized void addAdvancement(Advancement a) {
        if (advancements.size() >= MAX_ADVANCEMENTS) advancements.remove(0);
        if (!advancements.contains(a)) advancements.add(a);
    }

    /** Everything waiting for quests, one batch per team with players, and empties the box. */
    public synchronized List<QuestBatch> drainQuests() {
        List<QuestBatch> out = new ArrayList<>();
        for (var e : quests.entrySet()) {
            Set<UUID> who = players.getOrDefault(e.getKey(), Set.of());
            if (e.getValue().isEmpty() || who.isEmpty()) continue;
            out.add(new QuestBatch(e.getKey(), List.copyOf(e.getValue()), List.copyOf(who)));
        }
        quests.clear();
        players.clear();
        return out;
    }

    /** At most one post's worth of advancements, taken out of the box. */
    public synchronized List<Advancement> drainAdvancements() {
        int n = Math.min(ADVANCEMENTS_PER_POST, advancements.size());
        List<Advancement> out = new ArrayList<>(advancements.subList(0, n));
        advancements.subList(0, n).clear();
        return out;
    }

    /** Puts back a batch that could not be sent. */
    public void retry(QuestBatch b) {
        addQuests(b.team(), b.done(), b.players());
    }

    public synchronized void retry(List<Advancement> list) {
        for (int i = list.size() - 1; i >= 0; i--) {
            if (advancements.size() >= MAX_ADVANCEMENTS) break;
            if (!advancements.contains(list.get(i))) advancements.add(0, list.get(i));
        }
    }

    public synchronized boolean isEmpty() {
        return quests.values().stream().allMatch(Set::isEmpty) && advancements.isEmpty();
    }
}
