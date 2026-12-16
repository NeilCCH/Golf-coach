import PhotosUI
import SwiftUI
import UIKit

enum Avatar {
    static let size: CGFloat = 256

    /// 從照片中央裁一個正方形，縮成小張 JPEG。
    static func make(from data: Data) -> Data? {
        guard let image = UIImage(data: data) else { return nil }
        let w = image.size.width, h = image.size.height
        let side = min(w, h)
        guard side > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format)
        let scaled = renderer.image { _ in
            let k = size / side
            image.draw(in: CGRect(x: -(w - side) / 2 * k, y: -(h - side) / 2 * k, width: w * k, height: h * k))
        }
        return scaled.jpegData(compressionQuality: 0.85)
    }
}

/// 圓形頭像；沒有照片時顯示人形圖示。
struct AvatarImage: View {
    let data: Data?
    var diameter: CGFloat = 28

    var body: some View {
        if let data, let image = UIImage(data: data) {
            Image(uiImage: image)
                .resizable()
                .scaledToFill()
                .frame(width: diameter, height: diameter)
                .clipShape(Circle())
        } else {
            Image(systemName: "person.crop.circle")
                .resizable()
                .scaledToFit()
                .frame(width: diameter, height: diameter)
                .foregroundStyle(.tint)
        }
    }
}

/// 球友檔案最上面的頭像設定。
struct AvatarSection: View {
    @EnvironmentObject private var profileStore: ProfileStore
    @State private var item: PhotosPickerItem?
    @State private var failed = false

    var body: some View {
        Section {
            HStack(spacing: 16) {
                AvatarImage(data: profileStore.avatar, diameter: 72)
                VStack(alignment: .leading, spacing: 6) {
                    PhotosPicker(profileStore.avatar == nil ? "選擇照片" : "更換照片", selection: $item, matching: .images)
                    if profileStore.avatar != nil {
                        Button("移除", role: .destructive) { profileStore.setAvatar(nil) }
                    }
                }
                .buttonStyle(.borderless)
            }
            if failed {
                Text("這張照片讀不出來，換一張試試。").font(.footnote).foregroundStyle(.orange)
            }
        } header: {
            Text("頭像")
        } footer: {
            Text("只存在這支手機，不會傳給 AI 教練。")
        }
        .onChange(of: item) { _, picked in
            guard let picked else { return }
            Task {
                let raw = try? await picked.loadTransferable(type: Data.self)
                let avatar = raw.flatMap(Avatar.make(from:))
                await MainActor.run {
                    failed = avatar == nil
                    if let avatar { profileStore.setAvatar(avatar) }
                    item = nil
                }
            }
        }
    }
}
