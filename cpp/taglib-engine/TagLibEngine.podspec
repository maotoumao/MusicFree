# iOS 构建入口，与 CMakeLists.txt 等价：静态编入 TagEngine 与裁剪后的 TagLib
# TagLib 的 CMake 生成头由 apple/ 下的静态副本代替，格式开关须与 CMakeLists.txt 保持一致

Pod::Spec.new do |s|
  s.name         = 'TagLibEngine'
  s.version      = '1.0.0'
  s.summary      = 'Platform-neutral audio tag engine built on TagLib'
  s.homepage     = 'https://github.com/maotoumao/MusicFree'
  s.license      = 'AGPL-3.0-only'
  s.author       = 'MusicFree'
  s.platforms    = { :ios => '16.4' }
  s.source       = { :path => '.' }
  # use_frameworks! 下仍以静态库形态编入，避免为 TagLib 单独产出动态框架
  s.static_framework = true

  taglib = 'third_party/taglib/taglib'
  # 与 CMakeLists.txt 保留的格式一致：MPEG · Ogg/FLAC/Opus/Speex · MP4 · RIFF · APE/MPC/WavPack · ASF
  src_dirs = %w[
    toolkit mpeg mpeg/id3v1 mpeg/id3v2 mpeg/id3v2/frames
    ogg ogg/flac ogg/vorbis ogg/speex ogg/opus flac
    mp4 riff riff/aiff riff/wav ape mpc wavpack asf
  ]

  s.source_files = ['TagEngine.{h,cpp}', "#{taglib}/*.cpp"] + src_dirs.map { |d| "#{taglib}/#{d}/*.cpp" }
  s.public_header_files = 'TagEngine.h'
  s.preserve_paths = ['apple/*.h', "#{taglib}/**/*.{h,tcc}", 'third_party/taglib/3rdparty/utfcpp/source/**/*.h']
  s.libraries = 'z'

  header_dirs = ['apple', 'third_party/taglib/3rdparty/utfcpp/source', taglib] + src_dirs.map { |d| "#{taglib}/#{d}" }
  s.pod_target_xcconfig = {
    'HEADER_SEARCH_PATHS' => header_dirs.map { |d| "\"${PODS_TARGET_SRCROOT}/#{d}\"" }.join(' '),
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) HAVE_CONFIG_H=1 TAGLIB_STATIC=1',
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
    'GCC_SYMBOLS_PRIVATE_EXTERN' => 'YES',
    'GCC_WARN_INHIBIT_ALL_WARNINGS' => 'YES',
  }
end
