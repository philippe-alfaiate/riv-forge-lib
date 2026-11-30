-- riv-forge dashed stroke: a scripted path effect (unsigned).
-- Cuts every contour of the stroke into dashes. Inputs (set by the file,
-- animatable): dashLength, gapLength, offset (shifts the pattern along the
-- path; animate it to make the dashes travel).
return function()
	return {
		dashLength = 20,
		gapLength = 20,
		offset = 0,

		update = function(self, inPath, node)
			local out = Path.new()
			local dash = math.max(self.dashLength, 0)
			local period = dash + math.max(self.gapLength, 0)
			local contour = inPath:contours()
			while contour do
				local length = contour.length
				if dash <= 0 or period <= 0 then
					-- nothing to draw
				elseif dash >= period then
					contour:extract(0, length, out, true)
				else
					local start = -(self.offset % period)
					while start < length do
						local a = math.max(start, 0)
						local b = math.min(start + dash, length)
						if b > a then
							contour:extract(a, b, out, true)
						end
						start += period
					end
				end
				contour = contour.next
			end
			return out
		end,
	}
end
