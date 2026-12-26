import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { cleanJavaEnv, javaBin, run, type Jdk } from './java';
import { copyFiles, walk, writeAtomic } from './files';

/**
 * Asks the project's own build which classpath, JVM flags and arguments its run task uses.
 * This evaluates build.gradle, so it runs only after the user trusted the project, and always on a private copy.
 * gradlew.bat is not used: it only starts the wrapper jar, and a .bat file would put arguments through cmd.exe.
 */
const PROBE = `
gradle.projectsEvaluated {
  def p = gradle.rootProject
  p.tasks.register('battlebenchInspect') {
    doLast {
      def t = ['runJavaLocal', 'runJava', 'run'].collect { p.tasks.findByName(it) }.find { it instanceof JavaExec }
      if (t == null) throw new GradleException('no JavaExec run task found')
      def main = p.sourceSets.main
      new File(p.rootDir.parentFile, 'inspect.json').setText(groovy.json.JsonOutput.toJson([
        task: t.name, mainClass: t.mainClass.get(), jvmArgs: t.allJvmArgs, args: t.args, workingDir: t.workingDir.path,
        classpath: t.classpath.files.collect { it.path }, classes: main.output.classesDirs.files.collect { it.path },
        srcDirs: main.java.srcDirs.collect { it.path }, javaHome: System.getProperty('java.home'), javaVersion: System.getProperty('java.version'), gradle: gradle.gradleVersion]), 'UTF-8')
    }
  }
}
`;
export interface Probe { task: string; mainClass: string; jvmArgs: string[]; args: string[]; classpath: string[]; classes: string[]; srcDirs: string[]; workingDir: string; javaHome: string; javaVersion: string; gradle: string }

/** the parts of a project a build needs; never .git, replays, the viewer or build output */
export async function copyProject(from: string, to: string) {
  const top = new Set(['.git', '.gradle', '.idea', '.vscode', 'build', 'client', 'matches', 'node_modules', 'bench', '.venv', 'venv']);
  await copyFiles(walk(from, { skip: rel => top.has(rel), keep: r => r.includes('/') || !/\.(zip|bc\d\d|rms|jar|exe)$/i.test(r) }), to);
}
export async function gradleRun(jdk: Jdk, dir: string, args: string[], timeout: number) {
  const jar = path.join('gradle', 'wrapper', 'gradle-wrapper.jar');         // relative on purpose, see relTo in java.ts
  if (!fs.existsSync(path.join(dir, jar))) return { code: -1, out: '', err: 'gradle/wrapper/gradle-wrapper.jar is missing from the project', timedOut: false };
  return run(javaBin(jdk.home), ['-Xmx64m', '-Xms64m', '-Dorg.gradle.appname=gradlew', '-classpath', jar, 'org.gradle.wrapper.GradleWrapperMain', '--no-daemon', '--console=plain', ...args], { cwd: dir, timeout, env: { ...cleanJavaEnv(), JAVA_HOME: jdk.home } });
}
export async function probe(project: string, work: string, jdk: Jdk, online: boolean): Promise<{ ok: true; probe: Probe; copy: string } | { ok: false; error: string; needsDownload: boolean; log: string }> {
  const copy = path.join(work, 'project'), init = path.join(work, 'inspect.init.gradle'), out = path.join(work, 'inspect.json');
  await fsp.mkdir(copy, { recursive: true }); await copyProject(project, copy); writeAtomic(init, PROBE);
  const r = await gradleRun(jdk, copy, [...(online ? [] : ['--offline']), '--init-script', path.join('..', 'inspect.init.gradle'), '-q', 'battlebenchInspect'], 5 * 60000), log = (r.err + '\n' + r.out).trim();
  if (r.code !== 0 || !fs.existsSync(out)) {
    const dl = !online && /offline mode|No cached version|Could not resolve/i.test(log) || !online && /Downloading https?:|UnknownHost/i.test(log);
    return { ok: false, needsDownload: dl, log: log.slice(-6000), error: r.timedOut ? 'Gradle did not answer within 5 minutes.' : dl ? 'Gradle needs files it has not downloaded yet.' : /What went wrong:\s*([\s\S]{0,300}?)\n\s*\n/.exec(log)?.[1]?.trim() ?? 'Gradle stopped with an error.' };
  }
  return { ok: true, probe: JSON.parse(fs.readFileSync(out, 'utf8')) as Probe, copy };
}
