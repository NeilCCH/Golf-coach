import SwiftUI

@main
struct GolfCoachApp: App {
    @StateObject private var store = ShotStore()
    @StateObject private var bag = BagStore()
    @StateObject private var profile = ProfileStore()
    @StateObject private var sims = SimStore()
    @StateObject private var tasks = TaskStore()
    @StateObject private var rounds = RoundStore()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .modifier(SaveErrorAlert(store: store))
                .modifier(TaskSaveErrorAlert(tasks: tasks))
                .modifier(RoundSaveErrorAlert(rounds: rounds))
                .environmentObject(store)
                .environmentObject(bag)
                .environmentObject(profile)
                .environmentObject(sims)
                .environmentObject(tasks)
                .environmentObject(rounds)
                .tint(Theme.brand)
        }
    }
}

/// 紀錄存檔失敗時提示使用者；資料維持在失敗前的樣子
private struct SaveErrorAlert: ViewModifier {
    @ObservedObject var store: ShotStore

    func body(content: Content) -> some View {
        content.alert(
            "沒有存起來",
            isPresented: Binding(get: { store.saveError != nil }, set: { if !$0 { store.saveError = nil } })
        ) {
            Button("好", role: .cancel) {}
        } message: {
            Text(store.saveError ?? "")
        }
    }
}

/// 練習任務存檔失敗時提示使用者
private struct TaskSaveErrorAlert: ViewModifier {
    @ObservedObject var tasks: TaskStore

    func body(content: Content) -> some View {
        content.alert(
            "沒有存起來",
            isPresented: Binding(get: { tasks.saveError != nil }, set: { if !$0 { tasks.saveError = nil } })
        ) {
            Button("好", role: .cancel) {}
        } message: {
            Text(tasks.saveError ?? "")
        }
    }
}

/// 記分存檔失敗時提示使用者
private struct RoundSaveErrorAlert: ViewModifier {
    @ObservedObject var rounds: RoundStore

    func body(content: Content) -> some View {
        content.alert(
            "沒有存起來",
            isPresented: Binding(get: { rounds.saveError != nil }, set: { if !$0 { rounds.saveError = nil } })
        ) {
            Button("好", role: .cancel) {}
        } message: {
            Text(rounds.saveError ?? "")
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
