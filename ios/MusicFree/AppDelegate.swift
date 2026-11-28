internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  var reactNativeFactoryModuleName: String { "MusicFree" }

  // 只建 factory；窗口与 React Native 启动由 SceneDelegate 在场景连接时完成（iOS 27 SDK 强制场景生命周期）
  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    purgeStaleInbox()

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  /// 「用 MusicFree 打开」的文件由系统拷进 Documents/Inbox，只供当次播放：启动时清掉一天前加入的副本，
  /// 取不到加入时间的不动；刚交付、尚待 JS 打开的文件不受影响
  private func purgeStaleInbox() {
    let fm = FileManager.default
    guard let inbox = Inbox.url,
      let entries = try? fm.contentsOfDirectory(at: inbox, includingPropertiesForKeys: [.addedToDirectoryDateKey])
    else { return }
    Inbox.excludeFromBackup()
    let cutoff = Date().addingTimeInterval(-24 * 60 * 60)
    for entry in entries {
      guard let added = try? entry.resourceValues(forKeys: [.addedToDirectoryDateKey]).addedToDirectoryDate,
        added < cutoff else { continue }
      try? fm.removeItem(at: entry)
    }
  }

}

/// 系统交付的「打开方式」文件所在目录；首次交付时才由系统创建，故收到文件 URL 时也要补设不备份
enum Inbox {
  static var url: URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
      .appendingPathComponent("Inbox", isDirectory: true)
  }

  static func excludeFromBackup() {
    guard var inbox = url, FileManager.default.fileExists(atPath: inbox.path) else { return }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? inbox.setResourceValues(values)
  }
}

class SceneDelegate: ExpoAppSceneDelegate {
  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    if connectionOptions.urlContexts.contains(where: { $0.url.isFileURL }) { Inbox.excludeFromBackup() }
    super.scene(scene, willConnectTo: session, options: connectionOptions)
  }

  override func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    if URLContexts.contains(where: { $0.url.isFileURL }) { Inbox.excludeFromBackup() }
    super.scene(scene, openURLContexts: URLContexts)
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
