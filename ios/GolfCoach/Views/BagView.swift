import SwiftUI

/// 我的球袋：列出每支桿，點進去編輯
struct BagView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var bag: BagStore
    @State private var editing: BagClub?

    private var missingClubs: [String] {
        ShotSetup.clubs.filter { name in !bag.clubs.contains { $0.club == name } }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if bag.clubs.isEmpty {
                        Text("還沒有球桿。加入後，AI 教練會參考你的球具；也可以讓 AI 上網查原廠規格。")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    ForEach(bag.clubs) { club in
                        Button { editing = club } label: {
                            HStack {
                                Text(club.club).fontWeight(.semibold).foregroundStyle(.primary)
                                Spacer()
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text(club.headName.isEmpty ? "未填型號" : club.headName)
                                    if !club.shaftLine.isEmpty { Text(club.shaftLine).font(.caption) }
                                }
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.trailing)
                            }
                        }
                    }
                    .onDelete { indexSet in indexSet.map { bag.clubs[$0] }.forEach(bag.delete) }
                } footer: {
                    Text("可加入 1 號木、3／4／5／7／9 號木、2–6 號小雞腿、鐵桿與挖起桿；推桿不用加。木桿記球頭廠牌、型號、版本與配重可調參數，桿身重量、硬度、轉折點；鐵桿記桿頭廠牌、型號、版本，桿身重量、硬度。")
                }
            }
            .navigationTitle("我的球袋")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        ForEach(missingClubs, id: \.self) { name in
                            Button(name) { editing = BagClub(club: name) }
                        }
                    } label: {
                        Label("加入球桿", systemImage: "plus")
                    }
                    .disabled(missingClubs.isEmpty)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
            .sheet(item: $editing) { club in
                BagClubEditor(club: club, isNew: bag.clubs.contains { $0.id == club.id } == false) { saved in
                    bag.save(saved)
                    editing = nil
                } onDelete: {
                    bag.delete(club)
                    editing = nil
                }
            }
        }
    }
}

/// 一支桿的編輯表單：木桿與鐵桿顯示不同欄位
struct BagClubEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State private var draft: BagClub
    let isNew: Bool
    let onSave: (BagClub) -> Void
    let onDelete: () -> Void

    @State private var searching = false
    @State private var lookupError: String?
    @State private var found: ClubSpecs?

    init(club: BagClub, isNew: Bool, onSave: @escaping (BagClub) -> Void, onDelete: @escaping () -> Void) {
        _draft = State(initialValue: club)
        self.isNew = isNew
        self.onSave = onSave
        self.onDelete = onDelete
    }

    private var hasKey: Bool { !KeychainStore.loadAPIKey().isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section(draft.isWood ? "球頭" : "桿頭") {
                    HStack {
                        TextField("廠牌，例：TaylorMade", text: $draft.brand)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Menu {
                            ForEach(BagClub.brandSuggestions, id: \.self) { b in Button(b) { draft.brand = b } }
                        } label: {
                            Image(systemName: "chevron.down.circle")
                        }
                        .accessibilityLabel("常見廠牌")
                    }
                    TextField(draft.isWood ? "型號，例：Qi4D" : "型號，例：P790", text: $draft.model)
                        .autocorrectionDisabled()
                    TextField(draft.isWood ? "版本，例：標準版、LS、Max" : "版本，例：標準版、Pro", text: $draft.version)
                        .autocorrectionDisabled()
                    LabeledContent("桿面角度") {
                        TextField(draft.isWood ? "10.5°" : "30°", text: $draft.loft)
                            .multilineTextAlignment(.trailing)
                    }
                }

                specSection

                if draft.isWood {
                    Section {
                        ForEach(WeightDirection.allCases) { w in
                            Toggle(w.label, isOn: Binding(
                                get: { draft.adjustable.weights.contains(w) },
                                set: { on in
                                    draft.adjustable.weights.removeAll { $0 == w }
                                    if on { draft.adjustable.weights.append(w) }
                                }
                            ))
                        }
                        Toggle("套筒可調桿面角度（Loft）", isOn: $draft.adjustable.sleeveLoft)
                        Toggle("套筒可調 Lie 角（直立／平）", isOn: $draft.adjustable.sleeveLie)
                        TextField("目前設定，例：9g 後方、4g 前方，套筒 STD", text: $draft.adjustments)
                    } header: {
                        Text("配重可調參數")
                    } footer: {
                        Text("勾選配重能往哪裡移、套筒能調什麼；沒有可調就都不勾。AI 球具建議只會提這支桿做得到的調整。")
                    }
                }

                Section("桿身") {
                    LabeledContent("重量（克）") {
                        TextField(draft.isWood ? "40" : "95", value: $draft.shaftWeight, format: .number)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("硬度")
                        Picker("硬度", selection: $draft.flex) {
                            ForEach(BagClub.flexOptions, id: \.self) { Text($0).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    }
                    if draft.isWood {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("轉折點")
                            Picker("轉折點", selection: $draft.kickPoint) {
                                ForEach(BagClub.kickPointOptions, id: \.self) { Text($0).tag($0) }
                            }
                            .pickerStyle(.segmented)
                            .labelsHidden()
                        }
                    }
                    TextField(draft.isWood ? "型號（選填），例：Ventus TR Blue" : "型號（選填），例：Modus 105", text: $draft.shaftModel)
                        .autocorrectionDisabled()
                }

                Section("備註") {
                    TextField("備註", text: $draft.notes, axis: .vertical)
                }

                if !isNew {
                    Section {
                        Button("從球袋移除", role: .destructive, action: onDelete)
                    }
                }
            }
            .navigationTitle(isNew ? "加入\(draft.club)" : "編輯\(draft.club)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("儲存") { onSave(draft) }.fontWeight(.semibold) }
            }
        }
    }

    @ViewBuilder
    private var specSection: some View {
        Section {
            Button {
                Task { await lookup() }
            } label: {
                HStack {
                    if searching { ProgressView().padding(.trailing, 4) }
                    Text(searching ? "AI 搜尋中，約 30–90 秒…" : draft.specs == nil ? "AI 上網查這支桿的規格" : "重新上網查規格")
                }
            }
            .disabled(searching || draft.headName.isEmpty || !hasKey)

            if let lookupError {
                Text(lookupError).font(.footnote).foregroundStyle(Theme.amber)
            }
            if let specs = found ?? draft.specs {
                SpecCard(specs: specs)
                if found != nil {
                    HStack {
                        Button("不要套用") { found = nil }
                            .buttonStyle(.bordered)
                        Spacer()
                        Button("套用到這支桿") { apply() }
                            .buttonStyle(.borderedProminent)
                    }
                } else {
                    Button("移除規格", role: .destructive) { draft.specs = nil }
                        .font(.footnote)
                }
            }
        } header: {
            Text("原廠規格")
        } footer: {
            if !hasKey {
                Text("需要先到「設定」輸入 Claude API 金鑰。")
            } else if draft.headName.isEmpty {
                Text("先填廠牌和型號（版本有填更準），AI 會查原廠規格和能怎麼調。")
            } else if found != nil {
                Text("套用後會自動勾好「配重可調參數」，按「儲存」才會存起來。")
            } else if let specs = draft.specs {
                Text("已套用（\(specs.fetchedAt.formatted(date: .abbreviated, time: .omitted)) 查詢），請對照手上的桿確認。")
            }
        }
    }

    private func lookup() async {
        searching = true
        lookupError = nil
        defer { searching = false }
        do {
            found = try await ClubSpecLookup(apiKey: KeychainStore.loadAPIKey()).lookup(draft)
        } catch {
            lookupError = error.localizedDescription
        }
    }

    private func apply() {
        guard let specs = found else { return }
        draft.specs = specs
        if draft.isWood { draft.adjustable = specs.adjustability }
        if draft.loft.isEmpty, specs.lofts.count == 1 { draft.loft = specs.lofts[0] }
        found = nil
    }
}

struct SpecCard: View {
    let specs: ClubSpecs

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top) {
                Text(specs.model + (specs.year.isEmpty ? "" : "（\(specs.year)）")).font(.headline)
                Spacer()
                Text("可信度\(specs.confidenceLabel)")
                    .font(.caption)
                    .padding(.horizontal, 8).padding(.vertical, 2)
                    .background(specs.confidence == "low" ? Theme.amberBackground : Theme.brandBackground, in: Capsule())
                    .foregroundStyle(specs.confidence == "low" ? Theme.amber : Theme.brand)
            }
            row("桿面角度", specs.lofts.joined(separator: "、"))
            row("套筒", specs.sleeve.isEmpty ? "不可調／未查到" : specs.sleeve)
            row("配重", specs.weightSystem.isEmpty ? "不可調／未查到" : specs.weightSystem)
            row("可移方向", specs.weights.map(\.shortLabel).joined(separator: "、"))
            row("原廠桿身", specs.stockShafts.joined(separator: "、"))
            row("其他", specs.otherSpecs.joined(separator: "；"))
            row("設計特性", specs.character)
            ForEach(specs.caveats, id: \.self) { c in
                Label(c, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(Theme.amber)
            }
            if !specs.sources.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text("來源").font(.caption).foregroundStyle(.secondary)
                    ForEach(specs.sources, id: \.self) { s in
                        if let url = URL(string: s.url) {
                            Link(s.title, destination: url).font(.caption).lineLimit(1)
                        }
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func row(_ title: String, _ value: String) -> some View {
        if !value.isEmpty {
            HStack(alignment: .top, spacing: 8) {
                Text(title).foregroundStyle(.secondary).frame(width: 72, alignment: .leading)
                Text(value)
            }
            .font(.subheadline)
        }
    }
}
