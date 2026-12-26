package tracebot;

import battlecode.common.*;

/**
 * Writes what a bot knew and why it acted, one printed line for each step, in the form that Battlebench reads.
 * Copy this file into your own bot and change the package name. Nothing is sent anywhere: the lines go to the normal game output.
 *
 * Set ON to false for matches. ON is a compile time constant, so everything inside `if (Bb.ON)` then disappears from the
 * bot and costs no bytecode. With ON = true the bot spends bytecode on text and can therefore play a different game.
 */
final class Bb {
    static final boolean ON = true;
    /** only these units write lines; empty means all of them */
    static final int[] ONLY = {};
    /** only these rounds */
    static final int FROM = 0, TO = 2000;

    private static int round = -1, id = -1, seq = 0;
    private static boolean on;

    /** first call of every turn */
    static void turn(RobotController rc) {
        round = rc.getRoundNum(); id = rc.getID(); seq = 0; on = round >= FROM && round <= TO && ONLY.length == 0;
        if (round >= FROM && round <= TO) for (int k : ONLY) if (k == id) on = true;
    }
    /** writes one step and gives back its name, for later steps that build on it */
    static String log(String type, String fields) {
        String ref = round + "." + id + "." + seq;
        if (on) System.out.println("@bb1|" + seq + "|" + type + "|" + fields);
        seq++;
        return ref;
    }
    private static String at(MapLocation l) { return l == null ? "" : "|x=" + l.x + "|y=" + l.y; }
    private static String from(String src) { return src == null ? "" : "|src=" + src; }

    static String sense(RobotInfo r, String what) { return log("sense", "id=" + r.getID() + at(r.getLocation()) + "|text=" + what); }
    static String send(int raw, MapLocation about, String src, String what) { return log("send", "ch=squeak|raw=" + raw + at(about) + from(src) + "|text=" + what); }
    /** a squeak that was read. The app finds the squeak itself by its sender and content. */
    static String heard(Message m, MapLocation about) { return log("read", "ch=squeak|raw=" + m.getBytes() + "|id=" + m.getSenderID() + at(about)); }
    static String write(int slot, int raw, MapLocation about, String src, int until) { return log("write", "ch=array|i=" + slot + "|raw=" + raw + at(about) + from(src) + "|until=" + until); }
    static String read(int slot, int raw, MapLocation about) { return log("read", "ch=array|i=" + slot + "|raw=" + raw + at(about)); }
    static String target(MapLocation l, String src, String why) { return log("target", at(l).substring(1) + from(src) + "|text=" + why); }
    /** rule: what decided it. not: what else was possible and turned down. */
    static String decide(String what, String rule, String not) { return log("decide", "text=" + what + "|rule=" + rule + "|not=" + not + "|bc=" + Clock.getBytecodeNum()); }
    static String did(String what, boolean ok, String why) { return log("act", "text=" + what + "|ok=" + (ok ? 1 : 0) + (ok ? "" : "|not=" + why)); }
    /** anything else worth seeing, for example "role=guard|squad=2|king=8" */
    static String state(String fields) { return log("state", fields); }
}
