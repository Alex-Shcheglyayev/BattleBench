import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { unzipSync, zipSync } from 'fflate';
import { cleanJavaEnv } from '../../src/main/java';
import { engineJar, mapFile, replayFile, type M, type Rd } from './bc26';
import { tmp } from './lab';

/**
 * A stand-in for the engine: real Java, real class loading of both bots, but no game. It checks that everything the adapter hands over
 * can be used, then copies a prepared result out of its own jar. Bots named like "strong" beat the others.
 */
const MAIN = `package battlecode.server;
import java.io.*; import java.net.*; import java.nio.file.*;
public class Main {
  public static void main(String[] args) throws Exception {
    String a = p("game.team-a"), b = p("game.team-b"), map = p("game.maps");
    if (!new File(p("game.map-path"), map + ".map26").isFile()) throw new IOException("no map in " + p("game.map-path"));
    for (String t : new String[] { "a", "b" }) try (URLClassLoader l = new URLClassLoader(new URL[] { new File(p("game.team-" + t + ".url")).toURI().toURL() }, null)) { l.loadClass(p("game.team-" + t + ".package") + ".RobotPlayer"); }
    int seed = java.util.Arrays.hashCode(Files.readAllBytes(Path.of(p("game.map-path"), map + ".map26")));
    InputStream r = Main.class.getResourceAsStream("/results/" + a + "-" + b + "-" + map + "-" + seed); if (r == null) throw new IOException("no result for " + a + " " + b + " " + map);
    Files.copy(r, Path.of(p("server.save-file")));
    System.out.println("[server]     " + (a.contains("strong") || !b.contains("strong") ? a + " (A)" : b + " (B)") + " wins (round 4)"); System.out.println("cwd " + System.getProperty("user.dir"));
  }
  static String p(String k) { String v = System.getProperty("bc." + k); if (v == null) throw new IllegalStateException("bc." + k + " is not set"); return v; }
}`;
const javaHash = (b: Uint8Array) => b.reduce((h, x) => Math.imul(31, h) + (x << 24 >> 24) | 0, 1);
export function standinJar(maps: M[], bots: string[], rounds: Rd[]): Uint8Array {
  const d = tmp('engine'), src = path.join(d, 'battlecode', 'server', 'Main.java'), out = path.join(d, 'out'); fs.mkdirSync(path.dirname(src), { recursive: true }); fs.writeFileSync(src, MAIN.replace("(round 4)", `(round ${rounds.length})`)); execFileSync('javac', ['--release', '21', '-d', out, src], { stdio: 'pipe', env: cleanJavaEnv() });
  const files: Record<string, Uint8Array> = { ...unzipSync(engineJar(maps.filter((m, i) => maps.findIndex(x => x.name === m.name) === i))), 'battlecode/server/Main.class': fs.readFileSync(path.join(out, 'battlecode', 'server', 'Main.class')) };
  for (const m of maps) for (const a of bots) for (const b of bots) if (a !== b) files[`results/${a}-${b}-${m.name}-${javaHash(mapFile(m))}`] = replayFile({ a, b, map: m, rounds, winner: a.includes('strong') || !b.includes('strong') ? 1 : 2 });
  return zipSync(files);
}
