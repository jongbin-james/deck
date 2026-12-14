-- PowerPoint 세션: 열기 → (선택) 도형별 줄 조회 → PDF 저장 → (선택) Open XML 재저장 → 닫기
-- 인자: 1 입력 pptx(POSIX) 2 PDF 경로 3 재저장 경로("" = 생략) 4 줄 조회("1"/"0") 5 파일 이름
-- 출력(탭 구분): META 줄 하나, 도형마다 S 줄과 그 아래 L 줄들, 표 칸마다 C 줄(장 · 표 이름 · 행 · 열 · 줄 수 · 높이)과 그 아래 L 줄들
-- 이 스크립트는 자기가 연 프레젠테이션만 닫는다. PowerPoint를 종료하지 않는다.
-- 주의: tell 블록 안의 변수 이름이 PowerPoint 사전 용어(out 등)와 겹치면 상수로 해석된다 → 모든 변수에 v 접두어.
on run argv
	set vInPath to item 1 of argv
	set vPdfPath to item 2 of argv
	set vRtPath to item 3 of argv
	set vDoQuery to ((item 4 of argv) is "1")
	set vFileName to item 5 of argv
	set vInFile to POSIX file vInPath
	set vPdfFile to POSIX file vPdfPath
	if vRtPath is not "" then set vRtFile to POSIX file vRtPath
	set vText to ""
	set vStem to vFileName
	if vStem ends with ".pptx" then set vStem to text 1 thru -6 of vStem
	tell application "Microsoft PowerPoint"
		with timeout of 3600 seconds
		set vOpenBefore to count of presentations
		set vNamesBefore to {}
		repeat with vI from 1 to vOpenBefore
			set end of vNamesBefore to (name of presentation vI)
		end repeat
		open vInFile
		set vPres to missing value
		repeat with vI from 1 to count of presentations
			if (name of presentation vI) is vFileName then set vPres to presentation vI
		end repeat
		if vPres is missing value then
			-- 파일이 손상됐다고 보면 PowerPoint는 「이름 - 복구됨」 사본으로 연다. 그 사본이 열린 채 남으면 다음 열기가 모두 막힌다 —
			-- 이 세션이 연 것(열기 전에는 없던 이름 + 우리 파일 이름으로 시작)만 저장 없이 닫고 알린다
			set vRepaired to false
			repeat with vI from (count of presentations) to 1 by -1
				set vName to (name of presentation vI)
				if (vName starts with vStem) and (vNamesBefore does not contain vName) then
					close presentation vI saving no
					set vRepaired to true
				end if
			end repeat
			if vRepaired then error "PowerPoint가 이 파일을 손상된 것으로 보고 복구본으로 열었습니다(복구본은 닫았습니다) — 만든 PPTX의 구조에 문제가 있습니다: " & vFileName
			error "열린 프레젠테이션을 찾지 못했습니다: " & vFileName
		end if
		set vText to vText & "META" & tab & vOpenBefore & tab & (count of slides of vPres) & linefeed
		if vDoQuery then
			repeat with vS from 1 to count of slides of vPres
				set vSlide to slide vS of vPres
				repeat with vJ from 1 to count of shapes of vSlide
					set vShape to shape vJ of vSlide
					set vHasTF to false
					try
						set vHasTF to has text frame of vShape
					end try
					if vHasTF then
						set vFrame to text frame of vShape
						if has text of vFrame then
							set vRange to text range of vFrame
							set vLineCount to count of lines of vRange
							set vText to vText & "S" & tab & vS & tab & (name of vShape) & tab & vLineCount & tab & (bounds height of vRange) & tab & (bounds width of vRange) & tab & (top bounds of vRange) & tab & (left bounds of vRange) & linefeed
							repeat with vK from 1 to vLineCount
								set vText to vText & "L" & tab & (content of line vK of vRange) & linefeed
							end repeat
						end if
					end if
					-- 표: 칸마다 실제 줄(글상자 조회는 표 칸을 보지 않는다 — backlog #47)
					set vHasTable to false
					try
						set vHasTable to has table of vShape
					end try
					if vHasTable then
						set vTable to table object of vShape
						repeat with vR from 1 to count of rows of vTable
							repeat with vC from 1 to count of columns of vTable
								try
									set vCellFrame to text frame of (shape of (get cell from vTable row vR column vC))
									if has text of vCellFrame then
										set vRange to text range of vCellFrame
										set vLineCount to count of lines of vRange
										set vText to vText & "C" & tab & vS & tab & (name of vShape) & tab & vR & tab & vC & tab & vLineCount & tab & (bounds height of vRange) & linefeed
										repeat with vK from 1 to vLineCount
											set vText to vText & "L" & tab & (content of line vK of vRange) & linefeed
										end repeat
									end if
								end try
							end repeat
						end repeat
					end if
				end repeat
			end repeat
		end if
		save vPres in vPdfFile as save as PDF
		if vRtPath is not "" then save vPres in vRtFile as save as Open XML presentation
		close vPres saving no
		end timeout
	end tell
	return vText
end run
