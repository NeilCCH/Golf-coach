import PhotosUI
import SwiftUI
import UIKit

/// 一個模擬器場次：加入數據、與理想區間對照、診斷、AI 教練、報告
struct SimSessionView: View {
    let sessionID: UUID
    @EnvironmentObject private var sims: SimStore
    @EnvironmentObject private var bag: BagStore
    @EnvironmentObject private var profileStore: ProfileStore
    @EnvironmentObject private var shotStore: ShotStore
    @Environment(\.dismiss) private var dismiss

    @State private var photoItems: [PhotosPickerItem] = []
    @State private var showCamera = false
    @State private var reading = false
    @State private var readNotes: String?
    /// 照片上認出的球桿和這個場次記的不一樣時，提示要不要改
    @State private var clubHint: String?
    @State private var coaching = false
    @State private var errorMessage: String?
    @State private var editingShot: SimShot?
    @State private var copied = false
    @State private var copiedAsk = false
    @State private var confirmDelete = false

    private static let summaryFields: [SimField] = [.carry, .ballSpeed, .smash, .launchV, .spin, .launchH, .spinAxis]

    var body: some View {
        if let session = sims.session(id: sessionID) {
            content(session)
        } else {
            ContentUnavailableView("找不到這個場次", systemImage: "questionmark.folder")
        }
    }

    /// 數據有變動時，舊的 AI 教練回饋就不再對應，一併清掉
    private var hasAPIKey: Bool { !KeychainStore.loadAPIKey().isEmpty }

    private func update(clearCoach: Bool = true, _ change: (inout SimSession) -> Void) {
        guard var s = sims.session(id: sessionID) else { return }
        change(&s)
        if clearCoach {
            s.coach = nil
            s.coachedAt = nil
        }
        sims.save(s)
    }

    @ViewBuilder
    private func content(_ session: SimSession) -> some View {
        let analysis = SimDiagnose.analyze(session)
        let cs = analysis.averages[.clubSpeed]
        List {
            Section {
                Picker("球桿", selection: Binding(get: { session.club }, set: { club in
                    update { $0.club = club; $0.equipment = bag.club(for: club) }
                })) {
                    ForEach(ShotSetup.clubOptions(session.club), id: \.self) { Text($0).tag($0) }
                }
                Picker("慣用手", selection: Binding(get: { session.handedness }, set: { h in update { $0.handedness = h } })) {
                    ForEach(Handedness.allCases) { Text($0.label).tag($0) }
                }
                TextField("模擬器／場地，例：GolfZon、Trackman", text: Binding(get: { session.device }, set: { v in update(clearCoach: false) { $0.device = v } }))
                TextField("備註，例：Tee 插高半顆", text: Binding(get: { session.note }, set: { v in update(clearCoach: false) { $0.note = v } }))
                VStack(alignment: .leading, spacing: 4) {
                    if let e = session.equipment, !e.headName.isEmpty {
                        Text("球具：" + [e.headName, e.shaftLine].filter { !$0.isEmpty }.joined(separator: "・")).font(.subheadline)
                    } else {
                        Text("球袋裡沒有這支桿的資料").font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let current = bag.club(for: session.club), current != session.equipment {
                        Button("改用球袋目前的配置") { update { $0.equipment = current } }.font(.footnote)
                    }
                }
            } header: {
                Text(session.createdAt.formatted(date: .abbreviated, time: .shortened))
            }

            Section {
                PhotosPicker(selection: $photoItems, maxSelectionCount: 6, matching: .images) {
                    Label(reading ? (hasAPIKey ? "AI 讀取中…" : "本機辨識中…") : "選模擬器截圖／照片", systemImage: "photo.on.rectangle")
                }
                .disabled(reading)
                Button { showCamera = true } label: { Label("拍模擬器螢幕", systemImage: "camera") }
                    .disabled(reading || !UIImagePickerController.isSourceTypeAvailable(.camera))
                Button { editingShot = SimShot() } label: { Label("手動輸入一球", systemImage: "square.and.pencil") }
                if reading { ProgressView() }
                if let readNotes { Text(readNotes).font(.footnote).foregroundStyle(Theme.brand) }
                if let hint = clubHint, hint != session.club {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("模擬器畫面顯示的球桿是 \(hint)，這個場次記的是 \(session.club)。").font(.footnote)
                        HStack {
                            Button("改成 \(hint)") {
                                update { $0.club = hint; $0.equipment = bag.club(for: hint) }
                                clubHint = nil
                            }
                            .buttonStyle(.bordered)
                            Button("不用") { clubHint = nil }.buttonStyle(.bordered)
                        }
                        .font(.footnote)
                    }
                }
            } header: {
                Text("加入數據")
            } footer: {
                Text(hasAPIKey
                     ? "拍模擬器結果畫面，AI 會把數字讀出來；一次可選多張。讀完請對照螢幕檢查，方向統一為 L（左）／R（右）。"
                     : "拍模擬器結果畫面或選截圖，iPhone 本機就能讀出數字，不用 API Key、不用網路。一張圖算一球，讀完請對照螢幕檢查，方向統一為 L（左）／R（右）。")
            }

            if !session.shots.isEmpty {
                Section("每一球（\(analysis.shots.count) 球列入分析）") {
                    ForEach(Array(session.shots.enumerated()), id: \.element.id) { i, raw in
                        let shot = raw.derived
                        Button { editingShot = raw } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text("第 \(i + 1) 球").fontWeight(.semibold).foregroundStyle(.primary)
                                    if let t = shot.shotType { Text(t).font(.caption).foregroundStyle(.secondary) }
                                    if shot.excluded { Text("不列入").font(.caption).foregroundStyle(Theme.amber) }
                                }
                                FlowLayout(spacing: 4) {
                                    ForEach(Self.summaryFields.filter { shot[$0] != nil }) { k in
                                        StatusChip(
                                            text: "\(k.shortLabel) \(k.format(shot[k]))",
                                            status: SimRanges.status(shot[k], SimRanges.ideal(k, club: session.club, clubSpeed: shot[.clubSpeed] ?? cs))
                                        )
                                    }
                                }
                            }
                            .opacity(shot.excluded ? 0.5 : 1)
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                update { $0.shots.removeAll { $0.id == raw.id } }
                            } label: { Label("刪除", systemImage: "trash") }
                            Button(raw.excluded ? "列入" : "排除") {
                                update { s in
                                    if let j = s.shots.firstIndex(where: { $0.id == raw.id }) { s.shots[j].excluded.toggle() }
                                }
                            }
                            .tint(Theme.amber)
                        }
                    }
                }
            }

            tempoSection(session)

            if !analysis.shots.isEmpty {
                Section {
                    if let flight = analysis.ballFlight {
                        LabeledContent("球路判定", value: flight)
                    }
                    if analysis.flight.total > 0 {
                        Text(analysis.flight.note).font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(SimField.allCases.filter { analysis.averages[$0] != nil }) { f in
                        let avg = analysis.averages[f]
                        let range = SimRanges.ideal(f, club: session.club, clubSpeed: cs)
                        let status = SimRanges.status(avg, range)
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(f.shortLabel)
                                Text(range.map { "理想 \($0.text)" } ?? "—").font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(f.format(avg)).monospacedDigit()
                            StatusChip(text: SimRanges.statusLabel(f, status).isEmpty ? "—" : SimRanges.statusLabel(f, status), status: status)
                        }
                    }
                } header: {
                    Text("與理想區間對照" + (cs.map { String(format: "（桿速 %.0f mph）", $0) } ?? ""))
                } footer: {
                    if !SimMath.isDriver(session.club) { Text("目前一號木有完整的理想區間；其他球桿先比對擊球效率與方向。") }
                }

                Section {
                    if analysis.diagnoses.isEmpty { Text("數據都在理想範圍附近，沒有明顯問題。").foregroundStyle(.secondary) }
                    ForEach(analysis.diagnoses) { d in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(alignment: .top) {
                                Circle().fill(d.severity == .high ? Color.red : d.severity == .medium ? Theme.amber : Color.secondary)
                                    .frame(width: 8, height: 8).padding(.top, 6)
                                Text(d.title).fontWeight(.semibold)
                            }
                            ForEach(d.evidence, id: \.self) { Text("・\($0)").font(.subheadline) }
                            if !d.advice.isEmpty {
                                Text("先做：" + d.advice.joined(separator: "；")).font(.subheadline).foregroundStyle(Theme.amber)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                    ForEach(analysis.equipment, id: \.self) { q in
                        HStack(alignment: .top, spacing: 8) {
                            Text(q.tag)
                                .font(.caption).fontWeight(.semibold)
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(q.kind == .avoid ? Color.red.opacity(0.12) : Theme.brandBackground, in: Capsule())
                                .foregroundStyle(q.kind == .avoid ? Color.red : Theme.brand)
                            Text(q.text).font(.subheadline)
                        }
                    }
                } header: {
                    Text("數據診斷")
                } footer: {
                    if session.equipment == nil { Text("到「球友檔案 › 我的球袋」填這支桿的型號、桿身與可調參數，球具建議會更準。") }
                }

                Section {
                    if let coach = session.coach {
                        SimCoachCard(feedback: coach)
                    } else {
                        Text("把數據、理想區間、上面的診斷、節奏、球具和你的球友檔案一起交給 AI 教練，給出練習優先順序與球具建議。")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    let ask = SharePrompt.simAsk + "\n\n" + SimReport.markdown(session, analysis, profile: profileStore.profile?.lines ?? [])
                    ShareLink(item: ask, subject: Text("\(session.club) 模擬器數據")) {
                        Label("分享給我的 AI（Claude、ChatGPT、Gemini）", systemImage: "square.and.arrow.up")
                    }
                    Button {
                        UIPasteboard.general.string = ask
                        copiedAsk = true
                    } label: {
                        Label(copiedAsk ? "已複製" : "複製提問文字", systemImage: "doc.on.doc")
                    }
                    if hasAPIKey {
                        Button {
                            Task { await askCoach() }
                        } label: {
                            HStack {
                                if coaching { ProgressView().padding(.trailing, 4) }
                                Text(coaching ? "AI 教練分析中…" : session.coach == nil ? "在 App 內請 Claude 判斷" : "在 App 內請 Claude 重新判斷")
                            }
                        }
                        .disabled(coaching)
                    }
                } header: {
                    Text("AI 教練")
                } footer: {
                    Text(hasAPIKey
                         ? "上面的診斷是本機規則算的，離線也能看。也可以分享給你自己的 AI App，不用 API Key。"
                         : "上面的診斷是本機規則算的，離線也能看。選配：在「設定」填 Claude API Key，就能直接在 App 內判斷並保存結果。")
                }

                Section {
                    let report = SimReport.markdown(session, analysis, profile: profileStore.profile?.lines ?? [])
                    ShareLink(item: report, subject: Text("\(session.club) 模擬器數據分析")) {
                        Label("分享報告（LINE、AI…）", systemImage: "square.and.arrow.up")
                    }
                    Button {
                        UIPasteboard.general.string = report
                        copied = true
                    } label: {
                        Label(copied ? "已複製" : "複製報告", systemImage: "doc.on.doc")
                    }
                } header: {
                    Text("分析報告")
                } footer: {
                    Text("整理成和你之前與 Gemini 討論相同格式的 Markdown 文件，可以貼給其他 AI 接續討論，或傳到 LINE。")
                }
            }
        }
        .navigationTitle("\(session.club)・模擬器")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(role: .destructive) { confirmDelete = true } label: { Image(systemName: "trash") }
                    .accessibilityLabel("刪除這個場次")
            }
        }
        .confirmationDialog("刪除這個場次的所有數據？", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("刪除", role: .destructive) {
                sims.delete(sessionID)
                dismiss()
            }
        }
        .sheet(item: $editingShot) { shot in
            SimShotEditor(shot: shot, isNew: !session.shots.contains { $0.id == shot.id }) { saved in
                update { s in
                    if let j = s.shots.firstIndex(where: { $0.id == saved.id }) { s.shots[j] = saved } else { s.shots.append(saved) }
                }
                editingShot = nil
            }
        }
        .fullScreenCover(isPresented: $showCamera) {
            CameraImagePicker { image in
                showCamera = false
                if let image { Task { await read([image]) } }
            }
            .ignoresSafeArea()
        }
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            Task {
                var images: [UIImage] = []
                for item in items {
                    if let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) { images.append(image) }
                }
                photoItems = []
                await read(images)
            }
        }
        .alert("發生問題", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("好", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private func tempoTitle(_ v: ShotRecord, _ t: TempoCorrection.Effective) -> String {
        let tag = t.source == .device ? "（設備）" : t.source == .corrected ? "（已校正）" : ""
        return "\(v.setup.club)・\(v.createdAt.formatted(.dateTime.month().day()))・" + String(format: "%.2f / %.2f 秒", t.backswing, t.downswing) + tag
    }

    @ViewBuilder
    private func tempoSection(_ session: SimSession) -> some View {
        // 影片的節奏優先用自填設備數據，其次是依設備校正後的影片數字
        let tempoVideos: [(shot: ShotRecord, tempo: TempoCorrection.Effective)] = shotStore.shots.compactMap { v in
            TempoCorrection.effective(v, videos: shotStore.shots).map { (v, $0) }
        }
        Section {
            LabeledContent("上桿（秒）") {
                TextField("0.90", value: Binding(
                    get: { session.tempo.map(\.backswing).flatMap { $0 > 0 ? $0 : nil } },
                    set: { v in update { $0.tempo = Tempo(backswing: v ?? 0, downswing: $0.tempo?.downswing ?? 0) } }
                ), format: .number)
                .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
            }
            LabeledContent("下桿（秒）") {
                TextField("0.30", value: Binding(
                    get: { session.tempo.map(\.downswing).flatMap { $0 > 0 ? $0 : nil } },
                    set: { v in update { $0.tempo = Tempo(backswing: $0.tempo?.backswing ?? 0, downswing: v ?? 0) } }
                ), format: .number)
                .keyboardType(.decimalPad).multilineTextAlignment(.trailing)
            }
            if let t = session.validTempo {
                Text(String(format: "節奏比 %.2f : 1（常見約 3 : 1）", t.ratio)).font(.subheadline)
            }
            if !tempoVideos.isEmpty {
                Menu {
                    ForEach(tempoVideos, id: \.shot.id) { item in
                        Button(tempoTitle(item.shot, item.tempo)) {
                            update { $0.tempo = Tempo(backswing: item.tempo.backswing, downswing: item.tempo.downswing, fromVideo: true) }
                        }
                    }
                } label: {
                    Label("從揮桿影片帶入", systemImage: "film")
                }
            }
        } header: {
            Text("揮桿節奏")
        }
    }

    private func read(_ images: [UIImage]) async {
        guard !images.isEmpty else { return }
        reading = true
        readNotes = nil
        defer { reading = false }
        guard hasAPIKey else {
            await readLocally(images)
            return
        }
        let jpegs = images.compactMap { SimCoach.jpeg(from: $0) }
        do {
            let result = try await SimCoach.readPhotos(apiKey: KeychainStore.loadAPIKey(), jpegs: jpegs)
            guard !result.shots.isEmpty else {
                errorMessage = "照片中找不到模擬器數據，請拍清楚一點或改用手動輸入。"
                return
            }
            update { $0.shots += result.shots }
            readNotes = "已讀出 \(result.shots.count) 球。請對照螢幕檢查數字，尤其是左右方向。" + (result.notes.isEmpty ? "" : "（\(result.notes)）")
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// 沒有 API Key：用 iPhone 內建文字辨識，一張圖一球
    private func readLocally(_ images: [UIImage]) async {
        var shots: [SimShot] = []
        var club: String?
        for image in images {
            guard let result = try? await SimOCR.read(image) else { continue }
            if result.found >= 2 { shots.append(result.shot) }
            if club == nil { club = result.club }
        }
        guard !shots.isEmpty else {
            errorMessage = "照片中認不出模擬器數字。請正對螢幕、拍清楚一點，或改用手動輸入。"
            return
        }
        // 畫面上有顯示球桿：場次還沒有數據就直接改，已經有數據就先問
        clubHint = nil
        var clubNote = ""
        if let club, let session = sims.session(id: sessionID), club != session.club {
            if session.shots.isEmpty {
                update { $0.club = club; $0.equipment = bag.club(for: club) }
                clubNote = "已依模擬器畫面把球桿改成 \(club)。"
            } else {
                clubHint = club
            }
        }
        if shots.count == 1 {
            // 只有一張：直接打開編輯畫面，確認後再存
            readNotes = clubNote + "已用本機辨識讀出數字，請對照螢幕檢查，沒讀到的欄位可以補上，再按儲存。"
            editingShot = shots[0]
            return
        }
        update { $0.shots += shots }
        readNotes = clubNote + "已用本機辨識讀出 \(shots.count) 球。請點每一球對照螢幕檢查，尤其是左右方向。"
    }

    private func askCoach() async {
        guard let session = sims.session(id: sessionID) else { return }
        coaching = true
        defer { coaching = false }
        do {
            let background = PlayerBackground.current(profile: profileStore.profile, sims: sims.sessions, videos: shotStore.shots)
            let coach = try await SimCoach.requestCoach(
                apiKey: KeychainStore.loadAPIKey(), session: session, analysis: SimDiagnose.analyze(session), background: background
            )
            update(clearCoach: false) {
                $0.coach = coach
                $0.coachedAt = Date()
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

struct StatusChip: View {
    let text: String
    let status: RangeStatus

    var body: some View {
        Text(text)
            .font(.caption)
            .padding(.horizontal, 8).padding(.vertical, 2)
            .background(background, in: Capsule())
            .foregroundStyle(foreground)
    }

    private var background: Color {
        switch status {
        case .ok: return Theme.brandBackground
        case .low, .high: return Theme.amberBackground
        case .info: return Color(.secondarySystemBackground)
        }
    }

    private var foreground: Color {
        switch status {
        case .ok: return Theme.brand
        case .low, .high: return Theme.amber
        case .info: return .primary
        }
    }
}

struct SimCoachCard: View {
    let feedback: SimCoachFeedback

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(feedback.summary).fontWeight(.semibold)
            ForEach(feedback.diagnoses, id: \.title) { d in
                VStack(alignment: .leading, spacing: 2) {
                    Text(d.title).font(.subheadline).fontWeight(.semibold)
                        + Text("（把握度：\(d.confidence == "high" ? "高" : d.confidence == "medium" ? "中" : "低")）").font(.caption).foregroundColor(.secondary)
                    ForEach(d.evidence, id: \.self) { Text("・\($0)").font(.subheadline) }
                }
            }
            Text("練習優先順序").font(.headline)
            ForEach(feedback.actions, id: \.title) { a in
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(a.priority). \(a.title)").font(.subheadline).fontWeight(.semibold)
                    Text(a.how).font(.subheadline)
                    Text("複測：\(a.retest)").font(.caption).foregroundStyle(.secondary)
                }
            }
            if !feedback.equipment.isEmpty {
                Text("球具建議").font(.headline)
                ForEach(feedback.equipment, id: \.advice) { q in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(q.advice).font(.subheadline).fontWeight(.semibold)
                        Text(q.reason).font(.subheadline)
                        Text("時機：\(q.when)").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if !feedback.avoid.isEmpty {
                Text("暫時避免").font(.headline)
                ForEach(feedback.avoid, id: \.self) { Text("・\($0)").font(.subheadline) }
            }
            if !feedback.dataGaps.isEmpty {
                Text("資料不足：" + feedback.dataGaps.joined(separator: "；")).font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

/// 單球編輯：方向欄位用 L／R 切換，存成「右正左負」
struct SimShotEditor: View {
    @Environment(\.dismiss) private var dismiss
    let shot: SimShot
    let isNew: Bool
    let onSave: (SimShot) -> Void

    @State private var texts: [SimField: String] = [:]
    @State private var left: [SimField: Bool] = [:]
    @State private var shotType = ""

    var body: some View {
        NavigationStack {
            Form {
                ForEach(SimField.allCases) { f in
                    HStack {
                        Text(f.shortLabel + (f.unit.isEmpty ? "" : "（\(f.unit)）"))
                        Spacer()
                        TextField("—", text: Binding(get: { texts[f] ?? "" }, set: { texts[f] = $0 }))
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                            .frame(maxWidth: 100)
                        if f.signed {
                            Button("±") { texts[f] = Self.flipSign(texts[f] ?? "") }
                                .buttonStyle(.bordered)
                                .accessibilityLabel("\(f.shortLabel) 正負號")
                        }
                        if f.directional {
                            Picker(f.shortLabel, selection: Binding(get: { left[f] ?? false }, set: { left[f] = $0 })) {
                                Text("L").tag(true)
                                Text("R").tag(false)
                            }
                            .pickerStyle(.segmented)
                            .frame(width: 80)
                            .labelsHidden()
                        }
                    }
                }
                TextField("球路 Shot Type，例：Pull Fade", text: $shotType)
            }
            .navigationTitle(isNew ? "新增一球" : "編輯這一球")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("儲存") { onSave(build()) }.fontWeight(.semibold) }
            }
            .onAppear {
                for f in SimField.allCases {
                    if let v = shot[f] { texts[f] = String(format: "%.\(f.digits)f", f.directional ? abs(v) : v) }
                    if f.directional { left[f] = (shot[f] ?? 0) < 0 }
                }
                shotType = shot.shotType ?? ""
            }
        }
    }

    /// 數字鍵盤沒有負號：切換開頭的「-」
    static func flipSign(_ text: String) -> String {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return "-" }
        return t.hasPrefix("-") ? String(t.dropFirst()) : "-" + t
    }

    private func build() -> SimShot {
        var s = shot
        for f in SimField.allCases {
            let text = (texts[f] ?? "").replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces)
            guard let n = Double(text), n.isFinite else { s[f] = nil; continue }
            s[f] = f.directional ? abs(n) * ((left[f] ?? false) ? -1 : 1) : n
        }
        let t = shotType.trimmingCharacters(in: .whitespaces)
        s.shotType = t.isEmpty ? nil : t
        return s
    }
}

/// 用相機拍模擬器螢幕
struct CameraImagePicker: UIViewControllerRepresentable {
    let onFinish: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onFinish: (UIImage?) -> Void
        init(onFinish: @escaping (UIImage?) -> Void) { self.onFinish = onFinish }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onFinish(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onFinish(nil)
        }
    }
}
