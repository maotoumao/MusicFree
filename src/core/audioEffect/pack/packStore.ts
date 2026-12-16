/**
 * 已安装音效包的落盘与索引（契约 §5.4、§5.5）
 * - fx/packs/<pack.id>.mfeffect 是唯一数据来源；audioEffect.packs 索引只是缓存，读不回就从原文件重建
 * - fx/ir/<sha1>.wav 多包共享：删包 / 覆盖时只删已无人引用的
 * - 所有写操作串行（install / remove 不交错）
 * - 覆盖安装是「先放新、再提交索引、最后清旧」：任何一步失败旧版本都还在
 * - IR 先移到 fx/ir 下的临时名、核对大小后再改名；已存在的 fx/ir/<sha1>.wav 大小不符就重放覆盖
 */
import {
    exists,
    mkdir,
    moveFile,
    readDir,
    stat,
    unlink,
} from '@dr.pogodin/react-native-fs';

import {
    importTempDir,
    irDir,
    irFilePath,
    packFilePath,
    packKey,
    packsDir,
    samePackId,
} from '../paths';
import { installedPackOf, readInstalledPacks } from '../persisted';
import { presetIrRefs, rewriteIrPaths } from '../spec/manifest';

import { analyzePack } from './analyze';

import type { AnalyzedPack, ExtractedIr } from './analyze';
import type { EngineSupport } from '../spec/types';
import type { InstalledPack } from '../types';
import type { IConfig } from '@/core/config';

/** 覆盖安装时新原文件的暂存后缀 */
const STAGED_SUFFIX = '.staged';

/** 索引里存的 IR 名 */
function irNameOf(sha1: string): string {
    return `${sha1}.wav`;
}

/** 所有包引用到的 IR 名 */
function referencedIrs(packs: readonly InstalledPack[]): Set<string> {
    const names = new Set<string>();
    for (const pack of packs) {
        for (const preset of pack.presets) {
            presetIrRefs(preset).forEach(name => names.add(name));
        }
    }
    return names;
}

async function removeQuietly(path: string): Promise<void> {
    try {
        if (await exists(path)) {
            await unlink(path);
        }
    } catch {
        // 删不掉只是多占点空间，不影响正确性
    }
}

/**
 * 一个 IR 落到 fx/ir/<sha1>.wav：先移到同目录的临时名（可能跨文件系统，是复制）、核对大小，再同目录改名
 * 目标已存在且大小对得上才跳过：moveFile 改名失败会退成复制，进程被杀可能留下截断文件
 * 大小不符不先删目标（同一 sha1 可能被别的已安装包引用，删了会留空窗），靠最后的改名直接覆盖
 */
async function placeIr(ir: ExtractedIr, name: string): Promise<void> {
    const dest = irFilePath(name);
    if ((await exists(dest)) && (await stat(dest)).size === ir.size) {
        return;
    }
    const temp = `${dest}.partial`;
    await removeQuietly(temp);
    await moveFile(ir.path, temp);
    if ((await stat(temp)).size !== ir.size) {
        await removeQuietly(temp);
        throw new Error(`IR 不完整：${name}`);
    }
    await moveFile(temp, dest);
}

/**
 * 把解析好的包的 IR 落到私有目录（保留预设引用的那些），返回索引项（ir 改写成 `<sha1>.wav`）
 */
async function placePack(analyzed: AnalyzedPack): Promise<InstalledPack> {
    const { manifest } = analyzed;
    const presets = manifest.presets.map(preset => ({
        ...preset,
        nodes: rewriteIrPaths(preset.nodes, ref => {
            const ir = analyzed.irs.get(ref);
            // analyze 已保证保留下来的预设引用的 IR 都解出来了
            return ir ? irNameOf(ir.sha1) : ref;
        }),
    }));
    const pack = installedPackOf(manifest, Date.now(), presets);
    await mkdir(irDir);
    const needed = referencedIrs([pack]);
    for (const ir of analyzed.irs.values()) {
        const name = irNameOf(ir.sha1);
        if (needed.has(name)) {
            await placeIr(ir, name);
        }
    }
    return pack;
}

interface RebuildResult {
    packs: InstalledPack[];
    /** false = 有文件读不了（目录读不了 / 读文件出错），结果缺包 */
    complete: boolean;
}

class PackStore {
    readonly #config: IConfig;
    #packs: InstalledPack[] = [];
    /** 当前列表是完整的：可以据此回落选择、作为写操作的基线 */
    #complete = false;
    /** 当前列表是在引擎能力未知时重建的（没核对内置音效），能力取到后要复核 */
    #lenient = false;
    /** 上次 load 给的取能力函数（写操作前补读时沿用） */
    #support: (() => Promise<EngineSupport | undefined>) | undefined;
    #chain: Promise<unknown> = Promise.resolve();

    constructor(config: IConfig) {
        this.#config = config;
    }

    get packs(): readonly InstalledPack[] {
        return this.#packs;
    }

    /** 上次 load 得到的是完整列表；false 时调用方别据此回落选择 */
    get complete(): boolean {
        return this.#complete;
    }

    has(packId: string): boolean {
        return this.#packs.some(p => samePackId(p.id, packId));
    }

    /**
     * 读回索引（不可用则从原文件重建）；引用的 IR 文件丢了的预设丢弃（不改写索引）
     * @param support 取引擎能力（只在重建时才等它）：重建时核对内置音效与链版本；
     *   给出 undefined = 不核对内置音效（引擎清单没取到，免得把引用内置音效的预设误丢进缓存）
     */
    load(
        support?: () => Promise<EngineSupport | undefined>,
    ): Promise<readonly InstalledPack[]> {
        return this.#serial(() => this.#load(support, false));
    }

    /**
     * 引擎能力取到了：之前在能力未知时重建的列表按它重建一遍（丢掉引擎不认识的内置音效）
     * 返回列表是否有变化
     */
    revalidate(support: EngineSupport): Promise<boolean> {
        return this.#serial(async () => {
            if (!this.#lenient) {
                return false;
            }
            const before = JSON.stringify(this.#packs);
            await this.#load(async () => support, true);
            return JSON.stringify(this.#packs) !== before;
        });
    }

    async #load(
        support: (() => Promise<EngineSupport | undefined>) | undefined,
        forceRebuild: boolean,
    ): Promise<readonly InstalledPack[]> {
        this.#support = support ?? this.#support;
        const recovered = await this.#recoverStaged();
        let packs: InstalledPack[] | undefined;
        /** 读索引本身失败了（存储出错）：照样从原文件重建，但结果不当完整、不写回 */
        let readFailed = false;
        try {
            packs = forceRebuild
                ? undefined
                : readInstalledPacks(
                      this.#config.getStored('audioEffect.packs'),
                  );
        } catch {
            readFailed = true;
        }
        let complete = recovered && !readFailed;
        let lenient = false;
        let rebuilt = false;
        if (!packs) {
            const known = await this.#support?.();
            const result = await this.#rebuild(known);
            packs = result.packs;
            complete &&= result.complete;
            // 给了取能力函数却没取到：没核对内置音效（没有包时无所谓）
            lenient = !!this.#support && !known && packs.length > 0;
            rebuilt = true;
        }
        const checked = await this.#dropMissingIrs(packs);
        complete &&= checked.complete;
        // 缺包的、或没核对内置音效的结果不写缓存：下次启动（或能力取到后）再重建
        if (rebuilt && complete && !lenient) {
            this.#save(packs);
        }
        this.#packs = checked.packs;
        this.#complete = complete;
        this.#lenient = lenient;
        return this.#packs;
    }

    /**
     * 覆盖安装最后一步（暂存原文件改成正式名）失败时留下的 `<id>.mfeffect.staged`：
     * 正式文件不在就改回正式名，在就删掉暂存
     */
    /** 返回 false = 有暂存文件没能改回正式名（本次列表不当完整） */
    async #recoverStaged(): Promise<boolean> {
        try {
            if (!(await exists(packsDir))) {
                return true;
            }
            for (const file of await readDir(packsDir)) {
                if (!file.isFile() || !file.name.endsWith(STAGED_SUFFIX)) {
                    continue;
                }
                const target = file.path.slice(0, -STAGED_SUFFIX.length);
                if (await exists(target)) {
                    await removeQuietly(file.path);
                } else {
                    await moveFile(file.path, target);
                }
            }
            return true;
        } catch {
            // 下次 load 再试
            return false;
        }
    }

    /** 写操作前：列表不完整就再读一次，仍不完整则拒绝（绝不从缺包的列表提交索引） */
    async #ensureBaseline(): Promise<void> {
        if (!this.#complete) {
            await this.#load(undefined, false);
        }
        if (!this.#complete) {
            throw new Error('已安装包列表不完整，暂不能修改');
        }
    }

    /**
     * 安装解析好的包：IR 移进 fx/ir、原文件移进 fx/packs、更新索引，再清掉被覆盖的旧版本独占的 IR
     * zipPath 是原文件（会被移走）
     */
    install(analyzed: AnalyzedPack, zipPath: string): Promise<InstalledPack> {
        return this.#serial(async () => {
            await mkdir(packsDir);
            await this.#ensureBaseline();
            const packFile = packFilePath(analyzed.manifest.id);
            const staged = `${packFile}${STAGED_SUFFIX}`;
            let pack: InstalledPack;
            try {
                // 1. 新版本的 IR 与原文件先就位（原文件放暂存名，旧版本的原文件不动）
                pack = await placePack(analyzed);
                await removeQuietly(staged);
                await moveFile(zipPath, staged);
                // 2. 提交索引
                const next = [
                    ...this.#packs.filter(p => !samePackId(p.id, pack.id)),
                    pack,
                ];
                this.#save(next);
            } catch (e) {
                // 失败：旧版本原样保留；新放进来、没人引用的 IR 清掉
                await removeQuietly(staged);
                await this.#removeUnreferencedIrs(analyzed, this.#packs);
                throw e;
            }
            const previous = this.#packs.find(p => samePackId(p.id, pack.id));
            this.#packs = [
                ...this.#packs.filter(p => !samePackId(p.id, pack.id)),
                pack,
            ];
            // 3. 换上新原文件、清掉旧版本独占的 IR（失败只影响「索引丢了时的重建」，不影响使用）
            await removeQuietly(packFile);
            try {
                await moveFile(staged, packFile);
            } catch (e) {
                // 索引已提交、包可用；正式名缺失只影响重建，下次 load 时由 #recoverStaged 改回正式名
                console.warn('[audioEffect] 音效包原文件改名失败', e);
            }
            if (previous) {
                await this.#removeOrphanIrs(previous, this.#packs);
            }
            return pack;
        });
    }

    /** 删包：原文件 + 无人引用的 IR；不存在的 id 什么都不做 */
    remove(packId: string): Promise<void> {
        return this.#serial(async () => {
            await this.#ensureBaseline();
            const target = this.#packs.find(p => samePackId(p.id, packId));
            if (!target) {
                return;
            }
            const next = this.#packs.filter(p => !samePackId(p.id, packId));
            this.#save(next);
            this.#packs = next;
            await removeQuietly(packFilePath(packId));
            // 上次覆盖安装没改成正式名的暂存也删掉，免得下次 load 把它改回来、包又冒出来
            await removeQuietly(`${packFilePath(packId)}${STAGED_SUFFIX}`);
            await this.#removeOrphanIrs(target, next);
        });
    }

    /** 安装失败时：这次解出的 IR 里没被现有包引用的删掉 */
    async #removeUnreferencedIrs(
        analyzed: AnalyzedPack,
        packs: readonly InstalledPack[],
    ): Promise<void> {
        const used = referencedIrs(packs);
        for (const ir of analyzed.irs.values()) {
            const name = irNameOf(ir.sha1);
            if (!used.has(name)) {
                await removeQuietly(irFilePath(name));
            }
        }
    }

    #save(packs: readonly InstalledPack[]): void {
        this.#config.set('audioEffect.packs', [...packs]);
    }

    async #removeOrphanIrs(
        gone: InstalledPack,
        remaining: readonly InstalledPack[],
    ): Promise<void> {
        const stillUsed = referencedIrs(remaining);
        for (const name of referencedIrs([gone])) {
            if (!stillUsed.has(name)) {
                await removeQuietly(irFilePath(name));
            }
        }
    }

    /**
     * 丢掉引用的 IR 文件确实不在了的预设
     * 查询本身出错不算缺失（预设保留），但结果标为不完整
     */
    async #dropMissingIrs(
        packs: InstalledPack[],
    ): Promise<{ packs: InstalledPack[]; complete: boolean }> {
        const missing = new Set<string>();
        let complete = true;
        for (const name of referencedIrs(packs)) {
            try {
                if (!(await exists(irFilePath(name)))) {
                    missing.add(name);
                }
            } catch {
                complete = false;
            }
        }
        if (missing.size === 0) {
            return { packs, complete };
        }
        const kept = packs.map(pack => ({
            ...pack,
            presets: pack.presets.filter(
                preset => !presetIrRefs(preset).some(name => missing.has(name)),
            ),
        }));
        return { packs: kept, complete };
    }

    /**
     * 从 fx/packs/ 的原文件重建索引；内容坏了的文件跳过（原文件留着）
     * 目录读不了 / 读某个文件出错 → complete=false
     */
    async #rebuild(support?: EngineSupport): Promise<RebuildResult> {
        let files: { name: string; path: string; isFile(): boolean }[];
        try {
            files = (await exists(packsDir)) ? await readDir(packsDir) : [];
        } catch {
            return { packs: [], complete: false };
        }
        let complete = true;
        const packs: InstalledPack[] = [];
        const seen = new Set<string>();
        for (const file of files) {
            if (!file.isFile() || !file.name.endsWith('.mfeffect')) {
                continue;
            }
            const workDir = importTempDir(`rebuild-${Date.now()}`);
            try {
                await mkdir(workDir);
                const result = await analyzePack(file.path, workDir, support);
                if (result.ok === false) {
                    // failed = 读写出错（不是内容坏了）：这个包这次没读到
                    complete &&= result.error !== 'failed';
                    continue;
                }
                // 文件名不是自己声明的 id：多半是被人改过名，不认，免得两个文件争同一个 id
                if (packFilePath(result.pack.manifest.id) !== file.path) {
                    continue;
                }
                const pack = await placePack(result.pack);
                if (!seen.has(packKey(pack.id))) {
                    seen.add(packKey(pack.id));
                    packs.push(pack);
                }
            } catch {
                // 落 IR 出错：这个包这次没读到
                complete = false;
            } finally {
                await removeQuietly(workDir);
            }
        }
        return { packs, complete };
    }

    #serial<T>(task: () => Promise<T>): Promise<T> {
        const run = this.#chain.then(task);
        this.#chain = run.catch(() => undefined);
        return run;
    }
}

export { PackStore };
