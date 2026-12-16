# audiofx 的 JNI 契约：fx_jni.cpp 的导出符号名是 Java_<包>_<类>_<方法>，
# R8 改名或裁剪会导致 native 链接失败（UnsatisfiedLinkError），音效与播放器构建直接失效。
# 放在 consumer 规则里，随 AAR 传递给任何接入方
-keepclasseswithmembernames,includedescriptorclasses class fun.upup.musicfree.audiofx.FxNative {
    native <methods>;
}
