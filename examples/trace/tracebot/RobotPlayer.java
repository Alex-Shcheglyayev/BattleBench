package tracebot;

import battlecode.common.*;

/**
 * A small bot that shows how to use Bb. It is no good at the game. A rat that sees an enemy squeaks its place, the king writes
 * it into slot 4, and every other rat reads the slot and walks there while the news is fresh.
 */
public class RobotPlayer {
    static final int SLOT = 4, FRESH = 15;
    static MapLocation goal; static String goalFrom; static int goalRound = -99;

    static int pack(MapLocation l) { return 1 + (l.x / 2) * 31 + l.y / 2; }                                        // 1 to 930, shared slots hold 10 bits
    static MapLocation unpack(int v) { return v == 0 ? null : new MapLocation((v - 1) / 31 * 2, (v - 1) % 31 * 2); }

    public static void run(RobotController rc) throws GameActionException {
        while (true) {
            if (Bb.ON) Bb.turn(rc);
            try { if (rc.getType() == UnitType.RAT_KING) king(rc); else rat(rc); } catch (GameActionException e) { if (Bb.ON) Bb.did("exception", false, e.getMessage()); }
            Clock.yield();
        }
    }
    static void king(RobotController rc) throws GameActionException {
        for (Message m : rc.readSqueaks(rc.getRoundNum() - 1)) {
            int v = m.getBytes(); String src = null; if (Bb.ON) src = Bb.heard(m, unpack(v));
            rc.writeSharedArray(SLOT, v); if (Bb.ON) Bb.write(SLOT, v, unpack(v), src, rc.getRoundNum() + FRESH); break;
        }
    }
    static void rat(RobotController rc) throws GameActionException {
        RobotInfo[] foes = rc.senseNearbyRobots(-1, rc.getTeam().opponent());
        if (foes.length > 0) { int v = pack(foes[0].getLocation()); String saw = null; if (Bb.ON) saw = Bb.sense(foes[0], "enemy"); if (rc.squeak(v) && Bb.ON) Bb.send(v, foes[0].getLocation(), saw, "threat"); }
        int v = rc.readSharedArray(SLOT); MapLocation l = unpack(v);
        if (l != null && !l.equals(goal)) { goal = l; goalRound = rc.getRoundNum(); if (Bb.ON) goalFrom = Bb.read(SLOT, v, l); }
        boolean go = goal != null && rc.getRoundNum() - goalRound < FRESH;
        if (Bb.ON) { if (go) Bb.target(goal, goalFrom, "defend"); Bb.decide(go ? "go to the threat" : "walk on", "news younger than " + FRESH + " rounds", go ? "walk on" : "go to the threat"); }
        Direction d = go ? rc.getLocation().directionTo(goal) : rc.getDirection();
        if (d != Direction.CENTER && rc.canTurn(d) && rc.getDirection() != d) rc.turn(d);
        if (rc.canMoveForward()) { rc.moveForward(); if (Bb.ON) Bb.did("move " + d, true, ""); }
        else { if (Bb.ON) Bb.did("move " + d, false, rc.isMovementReady() ? "way blocked" : "cooldown"); if (rc.canTurn()) rc.turn(rc.getDirection().rotateRight()); }
    }
}
