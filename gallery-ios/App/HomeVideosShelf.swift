import GalleryStrings
import SafariServices
import SwiftUI

struct HomeVideosShelf: View {
  let main: MainModel
  @State private var presented = false

  var body: some View {
    if let session = main.features?.session,
       !main.core.appSettings.value.readOnly,
       let endpoint = main.core.connection.address(of: session),
       let url = homeVideosURL(endpoint) {
      Button {
        presented = true
      } label: {
        Label(main.strings(S.home_videos), systemImage: "play.tv")
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.vertical, 8)
      }
      .buttonStyle(.bordered)
      .accessibilityIdentifier("home-videos")
      .disabled(main.core.connection.link.value?.isAvailable != true)
      .sheet(isPresented: $presented) { VideoBrowser(url: url).ignoresSafeArea() }
    }
  }
}

private struct VideoBrowser: UIViewControllerRepresentable {
  let url: URL
  func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
  func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
