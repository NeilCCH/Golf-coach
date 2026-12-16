import SwiftUI

/// 同一支桿的所有紀錄：實際揮桿（影片）和模擬器分開看
struct ClubRecordsView: View {
    let club: String
    @EnvironmentObject private var store: ShotStore
    @EnvironmentObject private var sims: SimStore
    @AppStorage("clubRecordsTab") private var tab = Tab.video

    enum Tab: String { case video, sim }

    private var videos: [ShotRecord] { store.shots.filter { $0.setup.club == club } }
    private var sessions: [SimSession] { sims.sessions.filter { $0.club == club } }

    var body: some View {
        List {
            Section {
                VStack(spacing: 6) {
                    ClubArtView(club: club, width: 88)
                    Text("影片 \(videos.count) 支・模擬器 \(sessions.count) 場")
                        .font(.footnote).foregroundStyle(.secondary)
                    Picker("紀錄類型", selection: $tab) {
                        Text("實際揮桿 \(videos.count)").tag(Tab.video)
                        Text("模擬器 \(sessions.count)").tag(Tab.sim)
                    }
                    .pickerStyle(.segmented)
                    .padding(.top, 6)
                }
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
            }

            Section {
                if tab == .video {
                    if videos.isEmpty {
                        Text("這支桿還沒有揮桿影片。").foregroundStyle(.secondary)
                    }
                    ForEach(videos) { shot in
                        NavigationLink(value: shot.id) { ShotRow(shot: shot) }
                    }
                    .onDelete { indexSet in
                        indexSet.map { videos[$0] }.forEach(store.delete)
                    }
                } else {
                    if sessions.isEmpty {
                        Text("這支桿還沒有模擬器紀錄。").foregroundStyle(.secondary)
                    }
                    ForEach(sessions) { session in
                        NavigationLink(value: SimRoute(id: session.id)) { SimSessionRow(session: session) }
                    }
                    .onDelete { indexSet in
                        indexSet.map { sessions[$0].id }.forEach(sims.delete)
                    }
                }
            }
        }
        .navigationTitle(ClubNames.display(club))
        .navigationBarTitleDisplayMode(.inline)
    }
}
