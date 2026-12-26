import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanJavaEnv } from '../../src/main/java';
import { engineJar, mapFile, type M, type Rd } from './bc26';
import { standinJar } from './standin';
import { tmp } from './lab';

export const M1: M = { name: 'Small', w: 6, h: 4, walls: [0, 23], dirt: [1], mines: [[2, 1]], kings: [{ id: 1, x: 1, y: 1, team: 1 }, { id: 2, x: 4, y: 2, team: 2 }], seed: 42 };
export const rounds = (n: number): Rd[] => Array.from({ length: n }, (_, i) => ({ delivered: [i, 2 * i], bank: [1000 - i, 500], kings: [1, 2], babies: [2, 1], died: i === 39 ? [11] : [], turns: [{ id: 1, x: 1, y: 1, hp: 600 - i, acts: i === 0 ? [{ spawn: { id: 10, x: 2, y: 2, team: 1, type: 1 } }, { spawn: { id: 11, x: 2, y: 3, team: 1, type: 1 } }] : [] }, { id: 2, x: 4, y: 2, hp: 600, acts: i === 0 ? [{ spawn: { id: 12, x: 5, y: 3, team: 2, type: 1 } }] : [] }, { id: 10, x: i % 2 ? 2 : 3, y: 2, hp: 100, acts: i === 24 ? [{ attack: 12 }] : i === 4 ? [{ attack: 11 }] : [] }, ...(i < 39 ? [{ id: 11, x: 2, y: 3, hp: 100 }] : []), { id: 12, x: 5, y: 3, hp: 100 }] }));

export const GRADLE = `task runJavaLocal(type: JavaExec) {\n  mainClass = 'battlecode.server.Main'\n  jvmArgs = [\n    '--add-opens=java.base/a=ALL-UNNAMED',\n  ]\n}\nsourceSets { main { java.srcDirs = ["src"] } }\njava { sourceCompatibility = JavaVersion.VERSION_21 }\nimplementation group: 'org.battlecode', name: 'battlecode26-java', version: versions.battlecodeEngine\n`;
export const has = (c: string) => { try { execFileSync(c, ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } };
/** a project shaped like the real one, with invented bots */
export function project(): string {
  const d = tmp('project'), w = (f: string, s: string | Uint8Array) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };
  w('build.gradle', GRADLE); w('engine_version.txt', '1.2.4\n'); w('engine-libs/battlecode26-java-1.2.4.jar', engineJar([M1, { ...M1, name: 'Hall', seed: 2 }])); w('gradlew.bat', '@echo off');
  w('src/alpha/RobotPlayer.java', 'package alpha;\npublic class RobotPlayer { static final boolean DBG = false; static final boolean DBG_DRAW = true; public static void run() { shared.Util.x(); } }'); w('src/alpha_debug/RobotPlayer.java', 'package alpha_debug;\npublic class RobotPlayer { static final boolean DBG = true; public static void run() { } }');
  w('src/broken/RobotPlayer.java', 'package broken;\npublic class RobotPlayer { oops }'); w('src/moved/RobotPlayer.java', 'package elsewhere;\npublic class RobotPlayer { }'); w('src/shared/Util.java', 'package shared;\npublic class Util { public static void x() { } }'); w('src/py/bot.py', 'def turn(): pass');
  w('maps/Hall.map26', mapFile({ ...M1, name: 'Hall', seed: 3 })); w('bench/maps/Wrong.map26', mapFile({ ...M1, name: 'Right' })); w('bench/maps/bad.map26', 'nonsense');
  if (has('javac')) for (const v of ['Rival41', 'Rival38']) { const s = tmp('ext'); fs.mkdirSync(path.join(s, v)); fs.writeFileSync(path.join(s, v, 'RobotPlayer.java'), `package ${v};\npublic class RobotPlayer { public static void run() { } }`); execFileSync('javac', ['-d', path.join(d, 'bench', 'opponents', `rivals ${v}`), path.join(s, v, 'RobotPlayer.java')], { stdio: 'ignore', env: cleanJavaEnv() }); }
  return d;
}
/** the same project with an engine jar that really starts, see standin.ts */
export function standinProject(): string {
  const d = project(); fs.mkdirSync(path.join(d, 'src', 'alpha_strong')); fs.writeFileSync(path.join(d, 'src', 'alpha_strong', 'RobotPlayer.java'), 'package alpha_strong;\npublic class RobotPlayer { public static void run() { shared.Util.x(); } }');
  fs.writeFileSync(path.join(d, 'engine-libs', 'battlecode26-java-1.2.4.jar'), standinJar([M1, { ...M1, name: 'Hall', seed: 2 }, { ...M1, name: 'Hall', seed: 3 }], ['alpha', 'alpha_strong', 'vesper', 'vesper_debug', 'Rival41', 'Rival38'], rounds(120))); return d;
}
