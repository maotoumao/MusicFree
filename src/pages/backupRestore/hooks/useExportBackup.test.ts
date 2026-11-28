import { showToast } from '@/components/overlay';
import { backup, type BackupExportResult } from '@/core/backup';
import { atomStore } from '@/utils/atomStore';
import { showAlertDialog } from '@/widgets/overlays/AlertDialog';

import { backupOpAtom, endBackupOp } from '../store';

import { useExportBackup } from './useExportBackup';

jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useCallback: (callback: unknown) => callback,
}));
jest.mock('@/core/backup', () => ({
    backup: { exportBackupToDownloads: jest.fn() },
    classifyBackupFailure: jest.fn(() => 'other'),
    describeBackupFailure: jest.fn(() => 'error'),
}));
jest.mock('@/core/errorLog', () => ({ errorLog: { capture: jest.fn() } }));
jest.mock('@/components/overlay', () => ({ showToast: jest.fn() }));
jest.mock('@/i18n', () => ({ useT: () => (key: string) => key }));
jest.mock('@/infra/permission', () => ({
    openStorageSettings: jest.fn(),
    requestStorageWriteAccess: jest.fn(async () => 'granted'),
}));
jest.mock('@/widgets/overlays/AlertDialog', () => ({
    showAlertDialog: jest.fn(async () => undefined),
}));
jest.mock('@/widgets/overlays/ConfirmDialog', () => ({
    showConfirmDialog: jest.fn(),
}));

const mockExport = jest.mocked(backup.exportBackupToDownloads);

function exportResult(exceedsReadLimit: boolean): BackupExportResult {
    return {
        location: 'content://downloads/backup.json',
        sizeBytes: 1,
        exceedsInteropGuarantee: true,
        exceedsReadLimit,
    };
}

/** 导出在 hook 外异步跑完，以操作锁释放为准 */
async function exportToDownloads(
    exportTo: ReturnType<typeof useExportBackup>,
): Promise<void> {
    exportTo({
        destination: 'downloads',
        selection: ['musicSheets'],
    });
    while (atomStore.get(backupOpAtom) !== null) {
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

beforeEach(() => {
    jest.clearAllMocks();
    endBackupOp('exporting');
});

it('超过读取上限：弹窗用 overReadLimit 文案', async () => {
    mockExport.mockResolvedValue(exportResult(true));

    await exportToDownloads(useExportBackup());

    expect(showAlertDialog).toHaveBeenCalledWith({
        title: 'backupRestore.export.overReadLimit.title',
        message: 'backupRestore.export.overReadLimit.message',
    });
    expect(showToast).not.toHaveBeenCalled();
});

it('只超出互通保证：弹窗用 interopWarning 文案', async () => {
    mockExport.mockResolvedValue(exportResult(false));

    await exportToDownloads(useExportBackup());

    expect(showAlertDialog).toHaveBeenCalledWith({
        title: 'backupRestore.export.interopWarning.title',
        message: 'backupRestore.export.interopWarning.message',
    });
    expect(showToast).not.toHaveBeenCalled();
});
