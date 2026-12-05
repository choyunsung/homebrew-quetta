class QwenSetup < Formula
  desc "Configure the public Qwen Code CLI for the AMCG in-house model"
  homepage "https://github.com/choyunsung/homebrew-quetta"
  url "https://github.com/choyunsung/homebrew-quetta/archive/refs/tags/v0.1.6.tar.gz"
  sha256 "c7954b16962f805b06b53964a27b0a326ee0e9719a8c1c7f1a599e61c0b6a9a7"
  license "MIT"

  depends_on "node"
  depends_on "uv"

  def install
    libexec.install "libexec/qwen-setup.mjs"
    (bin/"qwen-setup").write <<~SH
      #!/bin/sh
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/qwen-setup.mjs" "$@"
    SH
  end

  def caveats
    <<~EOS
      Run once (and again any time) to apply the settings to ~/.qwen:
        qwen-setup
      Show differences only:
        qwen-setup --check
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/qwen-setup --version")
  end
end
