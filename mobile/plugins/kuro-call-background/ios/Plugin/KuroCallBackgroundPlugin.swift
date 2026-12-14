import Foundation
import AVFoundation
import Capacitor

@objc(KuroCallBackgroundPlugin)
public class KuroCallBackgroundPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "KuroCallBackgroundPlugin"
    public let jsName = "KuroCallBackground"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    @objc func start(_ call: CAPPluginCall) {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(
                .playAndRecord,
                mode: .voiceChat,
                options: [.allowBluetooth, .defaultToSpeaker]
            )
            try session.setActive(true, options: [])
            call.resolve(["audioSession": "active", "backgroundAudio": true])
        } catch {
            call.reject("通話用オーディオセッションを開始できませんでした", nil, error)
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        do {
            try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
            call.resolve()
        } catch {
            call.reject("通話用オーディオセッションを停止できませんでした", nil, error)
        }
    }
}
