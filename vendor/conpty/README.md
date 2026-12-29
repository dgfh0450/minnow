# ConPTY 1.25.261218001

Windows에 기본으로 든 ConPTY는 Kitty 이미지 데이터를 버린다. 그래서 Microsoft가 NuGet으로 배포하는
새 버전을 실행 파일 옆에 둔다 (`build.rs`가 복사하고 `portable-pty`가 `conpty.dll`을 먼저 찾는다).

- 출처: https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY/1.25.261218001
- 패키지 sha256: 86e2d70f26646b6d717471d31d3c66651de9c2d96fd3e893a798e1682c9054ed
- 소스: https://github.com/microsoft/terminal

MIT License

Copyright (c) Microsoft Corporation. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE
