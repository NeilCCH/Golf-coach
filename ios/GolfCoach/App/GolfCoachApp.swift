import SwiftUI

@main
struct GolfCoachApp: App {
    @StateObject private var store = ShotStore()
    @StateObject private var bag = BagStore()
    @StateObject private var profile = ProfileStore()
    @StateObject private var sims = SimStore()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environmentObject(store)
                .environmentObject(bag)
                .environmentObject(profile)
                .environmentObject(sims)
                .tint(Theme.brand)
        }
    }
}

enum Theme {
    static let brand = Color(red: 0x24 / 255, green: 0x36 / 255, blue: 0x5E / 255)
    static let gold = Color(red: 0xF2 / 255, green: 0xC9 / 255, blue: 0x4C / 255)
    static let amber = Color(red: 0x8A / 255, green: 0x44 / 255, blue: 0x09 / 255)
    static let amberBackground = Color(red: 0xFB / 255, green: 0xEB / 255, blue: 0xDD / 255)
    static let brandBackground = Color(red: 0xE6 / 255, green: 0xEA / 255, blue: 0xF4 / 255)
}
