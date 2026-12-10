package questline.link;

import net.minecraft.server.level.ServerPlayer;

import java.util.List;

/** What the mod reads from the quest mod on the server: FTB Quests when it is installed. */
public interface QuestSource {
    /** A team's id and the ids of its completed quests. */
    record TeamDone(String team, List<String> done) {}

    /** The player's team and what it has completed, or null when unknown. */
    TeamDone teamDone(ServerPlayer player);

    /** The player's team's progress on a quest, 0 to 100, or -1 when unknown. */
    int questPercent(ServerPlayer player, String questId);

    QuestSource NONE = new QuestSource() {
        @Override
        public TeamDone teamDone(ServerPlayer player) {
            return null;
        }

        @Override
        public int questPercent(ServerPlayer player, String questId) {
            return -1;
        }
    };
}
