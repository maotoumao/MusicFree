/**
 * 音效文件布局（契约 §5.4）：App 私有根下 fx/packs/<小写 pack.id>.mfeffect 存原文件、fx/ir/<sha1>.wav 存 IR（多包共享）
 * 导入 / 导出的临时文件放缓存目录，按前缀认领、启动时清理残留
 */
import { CachesDirectoryPath } from '@dr.pogodin/react-native-fs';

import { basePath } from '@/infra/paths';

const fxDir = `${basePath}/fx`;
const packsDir = `${fxDir}/packs`;
const irDir = `${fxDir}/ir`;

/** 导入会话的临时目录名前缀（缓存目录下） */
const IMPORT_TEMP_PREFIX = 'fx-import-';
const exportDir = `${CachesDirectoryPath}/fx-export`;

/** 包 id 不分大小写（与桌面端一致）：MyPack 与 mypack 是同一个包，落盘文件名用小写 */
function packKey(packId: string): string {
    return packId.toLowerCase();
}

/** 两个包 id 是否指同一个包 */
function samePackId(a: string, b: string): boolean {
    return packKey(a) === packKey(b);
}

/** 已安装包的原文件 */
function packFilePath(packId: string): string {
    return `${packsDir}/${packKey(packId)}.mfeffect`;
}

/** IR 文件（name 形如 `<sha1>.wav`） */
function irFilePath(name: string): string {
    return `${irDir}/${name}`;
}

/** 链里用的 IR 地址：file:// + 未编码的绝对路径（私有目录路径只含安全字符） */
function irUri(name: string): string {
    return `file://${irFilePath(name)}`;
}

/** 某次导入的临时目录 */
function importTempDir(token: string): string {
    return `${CachesDirectoryPath}/${IMPORT_TEMP_PREFIX}${token}`;
}

export {
    CachesDirectoryPath as cacheDir,
    exportDir,
    fxDir,
    IMPORT_TEMP_PREFIX,
    importTempDir,
    irDir,
    irFilePath,
    irUri,
    packFilePath,
    packKey,
    packsDir,
    samePackId,
};
