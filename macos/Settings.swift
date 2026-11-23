import SwiftUI

struct ConnectionSettings: View {
    @Environment(\.dismiss) private var dismiss
    @State var draft: Profile
    let save: (Profile) throws -> Void
    @State private var selected = -1
    @State private var error = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("连接设置 · \(draft.title)").font(.title2.bold())
            HStack {
                Picker("配置", selection: $selected) {
                    Text("决策服务").tag(-1)
                    ForEach(draft.workers.indices, id: \.self) { i in
                        Text(draft.workers[i].alias.isEmpty ? "新生成模型" : draft.workers[i].alias).tag(i)
                    }
                }
                Button("添加模型") {
                    draft.workers.append(Endpoint(alias: "model-\(draft.workers.count + 1)"))
                    selected = draft.workers.count - 1
                }
                Button("移除模型") {
                    let old = selected
                    selected = -1
                    draft.workers.remove(at: old)
                }.disabled(selected < 0)
            }
            Divider()
            if draft.workers.indices.contains(selected) {
                EndpointFields(endpoint: $draft.workers[selected], worker: true, local: false)
            } else {
                EndpointFields(endpoint: $draft.decision, worker: false, local: draft.id == "local")
            }
            Spacer()
            if !error.isEmpty { Text(error).foregroundStyle(.red).textSelection(.enabled) }
            HStack {
                Text("连接信息保存在此 Mac 的钥匙串中。").foregroundStyle(.secondary)
                Spacer()
                Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("保存设置") {
                    do { try draft.validate(); try save(draft); dismiss() }
                    catch { self.error = error.localizedDescription }
                }.keyboardShortcut(.defaultAction)
            }
        }.padding(24).frame(width: 630, height: 510)
    }
}

struct EndpointFields: View {
    @Binding var endpoint: Endpoint
    let worker: Bool
    let local: Bool
    private func mode(_ name: String) -> Binding<Bool> {
        Binding(get: { endpoint.inputs.contains(name) }, set: { on in
            endpoint.inputs.removeAll { $0 == name }
            if on { endpoint.inputs.append(name) }
        })
    }
    var body: some View {
        Form {
            if worker { TextField("模型别名", text: $endpoint.alias) }
            TextField("模型 ID", text: $endpoint.model)
            TextField("Endpoint", text: $endpoint.baseUrl, prompt: Text("http://127.0.0.1:8000/v1"))
            SecureField("API Key", text: $endpoint.apiKey)
            if local {
                Picker("决策协议", selection: $endpoint.protocolName) {
                    Text("System One").tag("systemone")
                    Text("Chat Completions").tag("chat")
                }
            }
            if worker {
                TextField("路由描述", text: $endpoint.description)
                HStack { Toggle("图片", isOn: mode("image")); Toggle("视频", isOn: mode("video")) }
                TextField("文本预算（字节）", value: $endpoint.textBudgetBytes, format: .number)
                Text("同一 Endpoint 的生成模型可留空 Key，复用决策服务的 Key。").font(.caption).foregroundStyle(.secondary)
            }
        }.textFieldStyle(.roundedBorder)
    }
}
