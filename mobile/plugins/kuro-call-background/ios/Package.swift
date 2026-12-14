// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "KuroCallBackgroundPlugin",
    platforms: [.iOS(.v14)],
    products: [
        .library(name: "KuroCallBackgroundPlugin", targets: ["KuroCallBackgroundPlugin"])
    ],
    dependencies: [
        .package(name: "Capacitor", path: "../../../node_modules/@capacitor/ios")
    ],
    targets: [
        .target(
            name: "KuroCallBackgroundPlugin",
            dependencies: [.product(name: "Capacitor", package: "Capacitor")],
            path: "Plugin"
        )
    ]
)
