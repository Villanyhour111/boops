Pod::Spec.new do |s|
  s.name = 'T3DocumentScanner'
  s.version = '1.0.0'
  s.summary = 'Scans paper documents into page images for the composer.'
  s.description = 'Presents the VisionKit document camera and returns each page as a JPEG file.'
  s.author = 'T3 Tools'
  s.homepage = 'https://t3tools.com'
  s.platform = :ios, '18.0'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'VisionKit'
  s.source_files = '*.swift'
end
