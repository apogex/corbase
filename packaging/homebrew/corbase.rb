cask "corbase" do
  version "2.1.3"
  sha256 "60623b25fceea5d7c9698823f1e83b362f86bbb5eab7ccb72fb7777344c9df09"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}.dmg"
  name "Corbase"
  desc "Local-first Apple Health recovery, sleep, and endurance analytics"
  homepage "https://corbase.app/"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :monterey
  depends_on arch: :arm64

  app "Corbase.app"

  zap trash: [
    "~/Library/Application Support/Corbase",
    "~/Library/Caches/com.apogex.corbase",
    "~/Library/Preferences/com.apogex.corbase.plist",
    "~/Library/Saved Application State/com.apogex.corbase.savedState",
    "~/Library/WebKit/com.apogex.corbase",
  ]
end
