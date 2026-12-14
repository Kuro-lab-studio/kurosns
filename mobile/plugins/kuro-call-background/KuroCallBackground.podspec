Pod::Spec.new do |s|
  s.name = 'KuroCallBackground'
  s.version = '1.0.0'
  s.summary = 'Native background audio support for KURO SNS calls'
  s.license = { :type => 'MIT' }
  s.homepage = 'https://kurolab.cc.cd/kurosns/mobile/'
  s.author = 'KURO Lab'
  s.source = { :path => '.' }
  s.ios.deployment_target = '14.0'
  s.source_files = 'ios/Plugin/**/*.{swift,h,m}'
  s.dependency 'Capacitor'
  s.swift_version = '5.9'
end
