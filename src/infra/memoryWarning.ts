import { AppState } from 'react-native';

/** 系统内存紧张。iOS 由 RN 发出；安卓 RN 不发，由 MainApplication.onLowMemory 补上 */
const onMemoryWarning = (listener: () => void): void => {
    AppState.addEventListener('memoryWarning', listener);
};

export { onMemoryWarning };
