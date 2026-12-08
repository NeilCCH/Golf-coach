import SwiftUI

@main
struct GolfCoachApp: App {
    @StateObject private var store = ShotStore()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environmentObject(store)
                .tint(Theme.green)
        }
    }
}

enum Theme {
    static let green = Color(red: 0x1E / 255, green: 0x6B / 255, blue: 0x47 / 255)
    static let amber = Color(red: 0x8A / 255, green: 0x44 / 255, blue: 0x09 / 255)
    static let amberBackground = Color(red: 0xFB / 255, green: 0xEB / 255, blue: 0xDD / 255)
    static let greenBackground = Color(red: 0xE3 / 255, green: 0xEF / 255, blue: 0xE7 / 255)
}
