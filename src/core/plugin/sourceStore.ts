/**
 * 插件源码存储：app 私有目录 plugins/ 下按文件名读写
 * 路径 = basePath/plugins/<file>（basePath 按平台，= legacy 原路径，老用户零迁移）
 */
import {
    exists,
    mkdir,
    readDir,
    readFile,
    unlink,
    writeFile,
} from '@dr.pogodin/react-native-fs';

import { basePath } from '@/infra/paths';

/** 插件源码目录 */
const PLUGINS_DIR = `${basePath}/plugins`;

/**
 * 插件源码文件名：新装为 <sha256>.js，legacy 为 <nanoid>.js；都只含 [A-Za-z0-9_-]
 * 文件名来自持久化注册表，读 / 删前校验，挡住被篡改成带路径分隔符的值
 */
const SOURCE_FILE_PATTERN = /^[A-Za-z0-9_-]+\.js$/;

export class PluginSourceStore {
    #pathOf(file: string): string {
        if (!SOURCE_FILE_PATTERN.test(file)) {
            throw new Error(`非法插件源码文件名: ${file}`);
        }
        return `${PLUGINS_DIR}/${file}`;
    }

    /** 确保 plugins/ 存在（首次运行时目录还没建，readDir/writeFile 会失败） */
    async #ensureDir(): Promise<void> {
        if (!(await exists(PLUGINS_DIR))) {
            await mkdir(PLUGINS_DIR);
        }
    }

    async save(file: string, source: string): Promise<void> {
        await this.#ensureDir();
        await writeFile(this.#pathOf(file), source, 'utf8');
    }

    async read(file: string): Promise<string> {
        return readFile(this.#pathOf(file), 'utf8');
    }

    async list(): Promise<string[]> {
        await this.#ensureDir();
        const entries = await readDir(PLUGINS_DIR);
        // 命名不合规的文件读删都会被拒，不列出，免得对账反复把它当陌生文件处理
        return entries
            .filter(it => it.isFile() && SOURCE_FILE_PATTERN.test(it.name))
            .map(it => it.name);
    }

    async remove(file: string): Promise<void> {
        return unlink(this.#pathOf(file));
    }
}
